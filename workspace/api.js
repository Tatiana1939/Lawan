const express = require('express');
const { randomBytes, createHash } = require('node:crypto');
const { verify, transaction } = require('./db');
const { installCalendarRoutes }=require('./calendar-routes');

const digest = value => createHash('sha256').update(value).digest('hex');
const scope = (alias, slot) => `(${alias}.lead_id=$${slot} OR EXISTS (
    SELECT 1 FROM matter_member mm WHERE mm.matter_id=${alias}.id AND mm.staff_id=$${slot}))`;
const manager = (user, matter) => user.role === 'admin' || (user.role === 'lead' && matter.lead_id === user.id);

function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
}
function field(value, max = 200) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, 'Проверьте заполнение полей.');
    return value.trim();
}

function createApi(pool, adapters) {
    const router = express.Router();
    const add = (method, path, handler) => router[method](path, (req, res, next) =>
        Promise.resolve().then(() => handler(req, res)).catch(next));
    const one = async (db, sql, args) => (await db.query(sql, args)).rows[0];
    const list = async (res, sql, args) => res.json((await pool.query(sql, args)).rows);
    async function matter(db, id, user) {
        const row = await one(db, 'SELECT m.* FROM matter m WHERE m.id=$1 AND ' + scope('m', 2), [id,user.id]);
        if (!row) fail(404, 'Дело недоступно.');
        return row;
    }
    async function task(db, id, user, lock = false) {
        const row = await one(db, 'SELECT t.*, t.due_on::text AS due_on, m.lead_id FROM task t JOIN matter m ON m.id=t.matter_id WHERE t.id=$1 AND ' +
            scope('m', 2) + (lock ? ' FOR UPDATE OF t' : ''), [id,user.id]);
        if (!row) fail(404, 'Задача недоступна.');
        return row;
    }
    async function eligible(db, matter, id) {
        const row = await one(db,`SELECT s.id FROM staff s WHERE s.id=$2 AND
            ($2=$3 OR EXISTS(SELECT 1 FROM matter_member WHERE matter_id=$1 AND staff_id=$2))`, [matter.id,id,matter.lead_id]);
        if (!row) fail(400,'Исполнитель должен входить в команду дела.');
    }
    async function record(db, actor, row) {
        await db.query('INSERT INTO task_activity(task_id,actor_id,snapshot) VALUES($1,$2,$3)',[row.id,actor.id,JSON.stringify(row)]);
    }
    async function assigned(db, row) {
        await db.query(`INSERT INTO notification(staff_id,task_id,kind,revision)
            VALUES($1,$2,'assigned',$3) ON CONFLICT DO NOTHING`,[row.owner_id,row.id,row.schedule_revision]);
    }
    async function insertTask(db, user, m, body) {
        const owner = Number(body.ownerId || user.id);
        if (owner !== user.id && !manager(user,m)) fail(403,'Назначение доступно руководителю дела.');
        await eligible(db,m,owner);
        const row = await one(db,`INSERT INTO task(matter_id,owner_id,title,starts_on,due_on,priority)
            VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
        [m.id,owner,field(body.title),body.startsOn || null,body.dueOn || null,body.priority || 'normal']);
        await record(db,user,row);
        await assigned(db,row);
        return row;
    }
    async function conversation(id,user) {
        const row = await one(pool,`SELECT c.* FROM conversation c LEFT JOIN task t ON c.task_id=t.id
            LEFT JOIN matter m ON m.id=t.matter_id
            WHERE c.id=$1 AND ((c.kind='task' AND ${scope('m',2)}) OR EXISTS (
            SELECT 1 FROM conversation_member cm WHERE cm.conversation_id=c.id AND cm.staff_id=$2))`,[id,user.id]);
        if (!row) fail(404,'Чат недоступен.');
        return row;
    }

    router.use(express.json({ limit:'7mb' }));
    router.use((req,res,next) => {
        res.set('Cache-Control','no-store');
        if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.headers.origin &&
            req.headers.origin !== req.protocol + '://' + req.get('host')) return res.sendStatus(403);
        next();
    });
    add('post','/sessions',async (req,res) => {
        const email = field(req.body.email).toLowerCase();
        const password = field(req.body.password,256);
        const user = await one(pool,'SELECT * FROM staff WHERE email=$1',[email]);
        if (!user || !verify(password,user.password)) fail(401,'Неверная почта или пароль.');
        const token = randomBytes(32).toString('hex');
        await pool.query("INSERT INTO session VALUES($1,$2,now()+interval '12 hours')",[digest(token),user.id]);
        res.cookie('lawan_session',token,{httpOnly:true,sameSite:'lax',secure:req.secure,maxAge:43200000,path:'/'}).sendStatus(204);
    });
    router.use((req,res,next) => {
        const token = /(?:^|;\s*)lawan_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
        if (!token) return res.sendStatus(401);
        req.sessionToken = digest(token);
        one(pool,`SELECT s.id,s.name,s.role,s.email FROM session x JOIN staff s ON s.id=x.staff_id
            WHERE x.token=$1 AND x.expires_at>now()`,[req.sessionToken]).then(user => {
            if (!user) return res.sendStatus(401);
            req.user=user;
            next();
        }).catch(next);
    });
    add('delete','/sessions/current',async(req,res)=>{
        await pool.query('DELETE FROM session WHERE token=$1',[req.sessionToken]);
        res.clearCookie('lawan_session',{path:'/'}).sendStatus(204);
    });
    add('get','/me',(req,res)=>res.json({...req.user, integrations:Object.fromEntries(Object.entries(adapters).map(([key,value])=>[key,value?(value.mode||'stub'):'off']))}));
    add('get','/staff',(req,res)=>list(res,'SELECT id,name,role,skills FROM staff ORDER BY name'));
    add('get','/clients',(req,res)=>list(res,`SELECT c.* FROM client c WHERE $2 OR EXISTS (
        SELECT 1 FROM matter m WHERE m.client_id=c.id AND ${scope('m',1)}) ORDER BY c.name`,
    [req.user.id,['lead','admin'].includes(req.user.role)]));
    add('post','/clients',async(req,res)=>{
        if (!['lead','admin'].includes(req.user.role)) fail(403,'Нет доступа к созданию клиента.');
        res.status(201).json(await one(pool,'INSERT INTO client(name,category,contact) VALUES($1,$2,$3) RETURNING *',
            [field(req.body.name),String(req.body.category||'').slice(0,200),String(req.body.contact||'').slice(0,500)]));
    });
    add('get','/matters',(req,res)=>list(res,`SELECT m.*,c.name AS client_name,s.name AS lead_name
        FROM matter m JOIN client c ON c.id=m.client_id JOIN staff s ON s.id=m.lead_id
        WHERE ${scope('m',1)} ORDER BY m.id`,[req.user.id]));
    add('post','/matters',async(req,res)=>{
        if (!['lead','admin'].includes(req.user.role)) fail(403,'Нет доступа к созданию дела.');
        const row = await transaction(pool,async db=>{
            const leadId = req.user.role === 'lead' ? req.user.id : Number(req.body.leadId);
            if (!await one(db,"SELECT id FROM staff WHERE id=$1 AND role='lead'",[leadId])) fail(400,'Выберите руководителя.');
            const m=await one(db,'INSERT INTO matter(client_id,lead_id,title,description) VALUES($1,$2,$3,$4) RETURNING *',
                [req.body.clientId,leadId,field(req.body.title),String(req.body.description||'').slice(0,4000)]);
            for (const id of new Set([req.user.id,leadId])) await db.query('INSERT INTO matter_member VALUES($1,$2)',[m.id,id]);
            return m;
        });
        res.status(201).json(row);
    });
    add('get','/matters/:id/team',async(req,res)=>{
        const m=await matter(pool,req.params.id,req.user);
        await list(res,`SELECT s.id,s.name,s.role,s.skills,
            (SELECT count(*) FROM task t WHERE t.owner_id=s.id AND t.status<>'done' AND t.matter_id=$1)::int AS load
            FROM staff s WHERE s.id=$2 OR EXISTS(SELECT 1 FROM matter_member mm WHERE mm.matter_id=$1 AND mm.staff_id=s.id)
            ORDER BY s.name`,[m.id,m.lead_id]);
    });
    add('put','/matters/:id/team/:staffId',async(req,res)=>{
        const m=await matter(pool,req.params.id,req.user);
        if (!manager(req.user,m)) fail(403,'Нет доступа к изменению команды.');
        await pool.query('INSERT INTO matter_member VALUES($1,$2) ON CONFLICT DO NOTHING',[m.id,req.params.staffId]);
        res.sendStatus(204);
    });
    add('get','/tasks',(req,res)=>list(res,`SELECT t.*,t.starts_on::text AS starts_on,t.due_on::text AS due_on,
        m.title AS matter_title,c.name AS client_name,s.name AS owner_name,m.lead_id
        FROM task t JOIN matter m ON m.id=t.matter_id JOIN client c ON c.id=m.client_id JOIN staff s ON s.id=t.owner_id
        WHERE ${scope('m',1)} ORDER BY t.id`,[req.user.id]));
    add('post','/tasks',async(req,res)=>{
        const row=await transaction(pool,async db=>insertTask(db,req.user,await matter(db,req.body.matterId,req.user),req.body));
        res.status(201).json(row);
    });
    add('patch','/tasks/:id',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const old=await task(db,req.params.id,req.user,true);
            if (old.version !== req.body.version) fail(409,'Задача обновилась. Обновите страницу.');
            const owner=Number(req.body.ownerId ?? old.owner_id);
            if (!manager(req.user,old) && (old.owner_id !== req.user.id || owner !== old.owner_id)) fail(403,'Нет доступа к изменению задачи.');
            const m=await matter(db,old.matter_id,req.user);
            await eligible(db,m,owner);
            const next=await one(db,`UPDATE task SET status=$2,owner_id=$3,version=version+1,
                schedule_revision=schedule_revision+CASE WHEN owner_id<>$3 OR
                    ($2='done')<>(status='done') OR due_on IS DISTINCT FROM $4::date THEN 1 ELSE 0 END,
                due_on=$4::date WHERE id=$1 RETURNING *`,[old.id,req.body.status ?? old.status,owner,
                Object.hasOwn(req.body,'dueOn') ? req.body.dueOn || null : old.due_on]);
            await record(db,req.user,next);
            if(owner!==old.owner_id) await assigned(db,next);
            return next;
        });
        res.json(row);
    });
    add('get','/tasks/:id/activity',async(req,res)=>{
        const row=await task(pool,req.params.id,req.user);
        await list(res,`SELECT a.created_at,a.snapshot,s.name FROM task_activity a JOIN staff s ON s.id=a.actor_id
            WHERE a.task_id=$1 ORDER BY a.id DESC LIMIT 50`,[row.id]);
    });
    add('post','/tasks/:id/conversation',async(req,res)=>{
        const row=await task(pool,req.params.id,req.user);
        res.json(await one(pool,`INSERT INTO conversation(title,kind,task_id) VALUES($1,'task',$2)
          ON CONFLICT(task_id) DO UPDATE SET task_id=EXCLUDED.task_id RETURNING *`,[row.title,row.id]));
    });
    installCalendarRoutes({add,pool,calendar:adapters.calendar,matter,field,fail,one,list});
    add('get','/events',(req,res)=>list(res,`SELECT e.* FROM calendar_event e JOIN matter m ON m.id=e.matter_id
        WHERE ${scope('m',1)} ORDER BY e.starts_at`,[req.user.id]));
    add('post','/events',async(req,res)=>{
        await matter(pool,req.body.matterId,req.user);
        res.status(201).json(await one(pool,'INSERT INTO calendar_event(matter_id,title,starts_at,ends_at) VALUES($1,$2,$3,$4) RETURNING *',
            [req.body.matterId,field(req.body.title),req.body.startsAt,req.body.endsAt]));
    });
    for (const method of ['patch','delete']) add(method,'/events/:id',async(req,res)=>{
        const row=await one(pool,'SELECT * FROM calendar_event WHERE id=$1',[req.params.id]);
        if(!row) fail(404,'Событие недоступно.');
        const m=await matter(pool,row.matter_id,req.user);
        if(!manager(req.user,m)) fail(403,'Изменение события доступно руководителю.');
        if(method==='delete') {
            await pool.query('DELETE FROM calendar_event WHERE id=$1',[row.id]);
            return res.sendStatus(204);
        }
        res.json(await one(pool,'UPDATE calendar_event SET title=$2,starts_at=$3,ends_at=$4 WHERE id=$1 RETURNING *',
            [row.id,field(req.body.title),req.body.startsAt,req.body.endsAt]));
    });
    add('get','/conversations',(req,res)=>list(res,`SELECT c.*, (SELECT count(*) FROM message x
        WHERE x.conversation_id=c.id AND x.id>cm.last_read AND x.staff_id IS DISTINCT FROM $1)::int AS unread
        FROM conversation c JOIN conversation_member cm ON cm.conversation_id=c.id
        WHERE cm.staff_id=$1 ORDER BY c.id DESC`,[req.user.id]));
    add('post','/conversations',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const {kind}=req.body;
            const ids=Array.isArray(req.body.members)?[...new Set(req.body.members.map(Number).filter(id=>id!==req.user.id))]:[];
            if(!['direct','group','assistant'].includes(kind) || (kind==='direct' && ids.length!==1) ||
                (kind==='group' && (ids.length<1 || ids.length>30)) || (kind==='assistant' && ids.length)) fail(400,'Проверьте тип и участников чата.');
            if(kind==='assistant' && !adapters.ai) fail(503,'Помощник отключён.');
            const peer=kind==='direct'?await one(db,'SELECT name FROM staff WHERE id=$1',ids):null;
            if(kind==='direct' && !peer) fail(400,'Участник не найден.');
            const key=kind==='direct'?[req.user.id,...ids].sort((a,b)=>a-b).join(':'):kind==='assistant'?'ai:'+req.user.id:null;
            const c=await one(db,`INSERT INTO conversation(title,kind,direct_key) VALUES($1,$2,$3)
                ON CONFLICT(direct_key) DO UPDATE SET direct_key=EXCLUDED.direct_key RETURNING *`,
            [kind==='assistant'?'ИИ-помощник':peer?.name || field(req.body.title),kind,key]);
            for(const id of [req.user.id,...ids]) await db.query('INSERT INTO conversation_member(conversation_id,staff_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[c.id,id]);
            return c;
        });
        res.status(201).json(row);
    });
    add('get','/conversations/:id/messages',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        await list(res,`SELECT * FROM (SELECT x.*,s.name FROM message x LEFT JOIN staff s ON s.id=x.staff_id
            WHERE conversation_id=$1 AND ($2::bigint IS NULL OR x.id<$2) ORDER BY x.id DESC LIMIT 100) recent ORDER BY id`,
        [c.id,req.query.before || null]);
    });
    add('put','/conversations/:id/read',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        await pool.query(`UPDATE conversation_member SET last_read=GREATEST(last_read,COALESCE(
            (SELECT id FROM message WHERE id=$3 AND conversation_id=$1),0))
            WHERE conversation_id=$1 AND staff_id=$2`,[c.id,req.user.id,req.body.messageId]);
        res.sendStatus(204);
    });
    add('post','/conversations/:id/messages',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        const body=field(req.body.body,4000);
        const reply=c.kind==='assistant' && adapters.ai ? await adapters.ai.reply(body) : null;
        const row=await transaction(pool,async db=>{
            const message=await one(db,'INSERT INTO message(conversation_id,staff_id,body,reply_to) VALUES($1,$2,$3,$4) RETURNING *',
                [c.id,req.user.id,body,req.body.replyTo || null]);
            if(reply) await db.query('INSERT INTO message(conversation_id,body,reply_to) VALUES($1,$2,$3)',[c.id,reply,message.id]);
            return message;
        });
        res.status(201).json(row);
    });
    add('get','/folders',(req,res)=>list(res,`SELECT f.* FROM folder f JOIN matter m ON m.id=f.matter_id
        WHERE ${scope('m',1)} ORDER BY f.id`,[req.user.id]));
    add('post','/folders',async(req,res)=>{
        const m=await matter(pool,req.body.matterId,req.user);
        res.status(201).json(await one(pool,'INSERT INTO folder(matter_id,name) VALUES($1,$2) RETURNING *',[m.id,field(req.body.name)]));
    });
    add('get','/documents',(req,res)=>list(res,`SELECT d.id,d.name,d.matter_id,d.folder_id,d.task_id,d.uploaded_at,
        octet_length(d.content) AS size,m.title AS matter_title,m.client_id
        FROM document d JOIN matter m ON m.id=d.matter_id WHERE ${scope('m',1)} ORDER BY d.id DESC`,[req.user.id]));
    add('post','/documents',async(req,res)=>{
        const m=await matter(pool,req.body.matterId,req.user);
        const name=field(req.body.name,240);
        if(/[\\/\x00-\x1f]/.test(name)) fail(400,'Недопустимое имя файла.');
        if(typeof req.body.content!=='string') fail(400,'Файл отсутствует.');
        const content=Buffer.from(req.body.content,'base64');
        if(!content.length || content.length>5*1024*1024) fail(400,'Размер файла должен быть от 1 байта до 5 МБ.');
        if(req.body.folderId && !await one(pool,'SELECT id FROM folder WHERE id=$1 AND matter_id=$2',[req.body.folderId,m.id])) fail(400,'Папка относится к другому делу.');
        if(req.body.taskId && !await one(pool,'SELECT id FROM task WHERE id=$1 AND matter_id=$2',[req.body.taskId,m.id])) fail(400,'Задача относится к другому делу.');
        const row=await one(pool,'INSERT INTO document(matter_id,folder_id,task_id,name,content) VALUES($1,$2,$3,$4,$5) RETURNING id,name',
            [m.id,req.body.folderId || null,req.body.taskId || null,name,content]);
        if(adapters.drive) await adapters.drive.mirror(row.id);
        res.status(201).json(row);
    });
    add('get','/documents/:id/content',async(req,res)=>{
        const row=await one(pool,`SELECT d.name,d.content FROM document d JOIN matter m ON m.id=d.matter_id
            WHERE d.id=$1 AND ${scope('m',2)}`,[req.params.id,req.user.id]);
        if(!row) fail(404,'Документ недоступен.');
        res.attachment(row.name).type('application/octet-stream').send(row.content);
    });
    add('get','/matters/:id/ai',async(req,res)=>{
        const m=await matter(pool,req.params.id,req.user);
        await list(res,'SELECT * FROM ai_artifact WHERE matter_id=$1 ORDER BY id DESC',[m.id]);
    });
    add('post','/matters/:id/ai',async(req,res)=>{
        const m=await matter(pool,req.params.id,req.user);
        if(!adapters.ai) fail(503,'Помощник отключён.');
        if(req.user.role==='assistant') fail(403,'Недостаточно прав для формирования отчёта.');
        const kind=req.body.kind;
        if(!['brief','report','tasks'].includes(kind)) fail(400,'Неизвестный вид результата.');
        const {rows}=await pool.query('SELECT id,title,status FROM task WHERE matter_id=$1 ORDER BY id',[m.id]);
        const output=await adapters.ai.generate(kind,m,rows);
        res.status(201).json(await one(pool,'INSERT INTO ai_artifact(matter_id,staff_id,kind,output) VALUES($1,$2,$3,$4) RETURNING *',
            [m.id,req.user.id,kind,JSON.stringify(output)]));
    });
    add('post','/ai/:id/apply',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const artifact=await one(db,"SELECT * FROM ai_artifact WHERE id=$1 AND kind='tasks' FOR UPDATE",[req.params.id]);
            if(!artifact) fail(404,'Предложение недоступно.');
            const m=await matter(db,artifact.matter_id,req.user);
            if(!manager(req.user,m)) fail(403,'Применение доступно руководителю.');
            if(artifact.applied_task_id) return {id:artifact.applied_task_id};
            const created=await insertTask(db,req.user,m,{title:artifact.output.title,ownerId:req.body.ownerId});
            await db.query('UPDATE ai_artifact SET applied_task_id=$2 WHERE id=$1',[artifact.id,created.id]);
            return created;
        });
        res.json(row);
    });
    add('get','/notifications',(req,res)=>list(res,`SELECT n.*,t.title FROM notification n JOIN task t ON t.id=n.task_id
        JOIN matter m ON m.id=t.matter_id WHERE n.staff_id=$1 AND ${scope('m',1)}
        AND (n.kind='assigned' OR (t.status<>'done' AND n.revision=t.schedule_revision))
        ORDER BY n.id DESC LIMIT 100`,[req.user.id]));
    add('patch','/notifications/:id',async(req,res)=>{
        await pool.query('UPDATE notification SET read_at=now() WHERE id=$1 AND staff_id=$2',[req.params.id,req.user.id]);
        res.sendStatus(204);
    });
    router.use((error,req,res,next)=>{
        if(res.headersSent) return next(error);
        if(error.status && error.status<500) return res.status(error.status).json({error:error.message});
        if(error.status===503) return res.status(503).json({error:error.message});
        if(['22P02','22007','22008','23503','23514'].includes(error.code)) return res.status(400).json({error:'Проверьте значения полей.'});
        console.error(error);
        res.status(500).json({error:'Ошибка сервера.'});
    });
    return router;
}

module.exports = { createApi };
