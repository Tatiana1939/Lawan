const {randomBytes}=require('node:crypto');
const {syncCalendar,calendarRemoteId}=require('./calendar');

function installCalendarRoutes({add,pool,calendar,matter,field,fail,one,list}) {
    function available() {
        if(!calendar) fail(503,'Синхронизация календаря отключена.');
    }
    async function leadMatter(id,user) {
        const row=await matter(pool,id,user);
        if(user.role!=='admin') fail(403,'Подключить календарь может администратор.');
        return row;
    }
    async function owned(id,user) {
        available();
        const row=await one(pool,`SELECT c.* FROM calendar_connection c JOIN matter m ON m.id=c.matter_id
            WHERE c.id=$1 AND c.staff_id=$2 AND EXISTS(SELECT 1 FROM staff s WHERE s.id=$2 AND s.role='admin') AND c.mode=$3`,[id,user.id,calendar.mode]);
        if(!row) fail(404,'Подключение календаря недоступно.');
        return row;
    }
    add('get','/calendar/connections',async(req,res)=>{
        if(!calendar) return res.json([]);
        await list(res,`SELECT c.id,c.matter_id,c.mode,c.synced_at,m.title
            FROM calendar_connection c JOIN matter m ON m.id=c.matter_id
            WHERE c.staff_id=$1 AND EXISTS(SELECT 1 FROM staff s WHERE s.id=$1 AND s.role='admin') AND c.mode=$2 ORDER BY id`,[req.user.id,calendar.mode]);
    });
    add('post','/calendar/connections',async(req,res)=>{
        available();
        const m=await leadMatter(req.body.matterId,req.user);
        const existing=await one(pool,'SELECT id FROM calendar_connection WHERE staff_id=$1 AND matter_id=$2 AND mode=$3',
            [req.user.id,m.id,calendar.mode]);
        if(existing) return res.json(existing);
        if(calendar.mode==='stub') {
            return res.status(201).json(await one(pool,`INSERT INTO calendar_connection(staff_id,matter_id,mode)
                VALUES($1,$2,'stub') ON CONFLICT(staff_id,matter_id,mode) DO UPDATE SET mode=EXCLUDED.mode RETURNING id`,[req.user.id,m.id]));
        }
        const state=randomBytes(32).toString('hex');
        const verifier=randomBytes(48).toString('base64url');
        await pool.query(`INSERT INTO calendar_oauth VALUES($1,$2,$3,$4,now()+interval '10 minutes')`,
            [state,req.sessionToken,verifier,m.id]);
        res.json({url:calendar.authorize(state,verifier)});
    });
    add('get','/calendar/oauth/callback',async(req,res)=>{
        if(calendar?.mode!=='live') fail(404,'Подключение недоступно.');
        const pending=await one(pool,`DELETE FROM calendar_oauth WHERE state=$1 AND session_token=$2
            AND expires_at>now() RETURNING *`,[req.query.state,req.sessionToken]);
        if(!pending) fail(400,'Срок подключения истёк. Начните снова.');
        if(req.query.error || !req.query.code) return res.redirect('/#settings/calendar');
        await leadMatter(pending.matter_id,req.user);
        const result=await calendar.connect(req.query.code,pending.verifier);
        await pool.query(`INSERT INTO calendar_connection(staff_id,matter_id,mode,refresh_token,remote_calendar_id)
            VALUES($1,$2,'live',$3,$4) ON CONFLICT(staff_id,matter_id,mode) DO NOTHING`,
        [req.user.id,pending.matter_id,result.refreshToken,result.calendarId]);
        res.redirect('/#settings/calendar');
    });
    add('delete','/calendar/connections/:id',async(req,res)=>{
        const conn=await owned(req.params.id,req.user);
        await pool.query('DELETE FROM calendar_connection WHERE id=$1',[conn.id]);
        res.sendStatus(204);
    });
    add('post','/calendar/connections/:id/events',async(req,res)=>{
        const conn=await owned(req.params.id,req.user);
        const row=await one(pool,`INSERT INTO calendar_link(connection_id,remote_id,event_id)
            SELECT $1,$2,e.id FROM calendar_event e WHERE e.id=$3 AND e.matter_id=$4
            ON CONFLICT(event_id) DO NOTHING RETURNING remote_id`,[conn.id,calendarRemoteId(),req.body.eventId,conn.matter_id]);
        if(!row && !await one(pool,'SELECT 1 FROM calendar_link WHERE connection_id=$1 AND event_id=$2',[conn.id,req.body.eventId]))
            fail(400,'Событие недоступно для синхронизации.');
        res.sendStatus(204);
    });
    add('post','/calendar/connections/:id/sync',async(req,res)=>{
        const conn=await owned(req.params.id,req.user);
        const conflict=typeof req.body?.eventId==='string' && /^[a-zA-Z0-9_@-]{1,1024}$/.test(req.body.eventId);
        const resolution=conflict && ['local','remote'].includes(req.body.choice)
            ? {[req.body.eventId]:req.body.choice} : {};
        res.json(await syncCalendar(pool,calendar,conn.id,req.user.id,resolution));
    });
    add('get','/calendar/connections/:id/stub-events',async(req,res)=>{
        const conn=await owned(req.params.id,req.user);
        if(calendar.mode!=='stub') fail(404,'Демонстрационный календарь отключён.');
        res.json((await calendar.list(pool,conn)).items);
    });
    for(const method of ['post','delete']) add(method,'/calendar/connections/:id/stub-events',async(req,res)=>{
        const conn=await owned(req.params.id,req.user);
        if(calendar.mode!=='stub') fail(404,'Демонстрационный календарь отключён.');
        const remoteId=req.body.id || calendarRemoteId();
        const valid=Number.isFinite(Date.parse(req.body.startsAt)) && Date.parse(req.body.endsAt)>Date.parse(req.body.startsAt);
        if(method==='post' && !valid) fail(400,'Окончание события должно быть позже начала.');
        const value=method==='post' ? {title:field(req.body.title),startsAt:req.body.startsAt,endsAt:req.body.endsAt} : null;
        await calendar.write(pool,conn,remoteId,value);
        res.sendStatus(204);
    });
}
module.exports={installCalendarRoutes};
