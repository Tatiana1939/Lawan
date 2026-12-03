const express = require('express');
const { randomBytes, createHash } = require('node:crypto');
const { hash, verify, transaction } = require('./db');
const { publicPushEndpoint }=require('./live-adapters');
const { installCalendarRoutes }=require('./calendar-routes');

const digest = value => createHash('sha256').update(value).digest('hex');
const scope = (alias, slot) => `(EXISTS (SELECT 1 FROM staff scope_user WHERE scope_user.id=$${slot} AND scope_user.role='admin') OR ${alias}.lead_id=$${slot} OR EXISTS (
    SELECT 1 FROM matter_member mm WHERE mm.matter_id=${alias}.id AND mm.staff_id=$${slot}))`;
const manager = (user, matter) => user.role === 'admin';

function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
}
function field(value, max = 200) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, 'Проверьте заполнение полей.');
    return value.trim();
}

function calendarColor(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) fail(400,'Выберите цвет заливки.');
    return value.toLowerCase();
}

function decodeUpload(value, maxBytes, errorMessage) {
    if(typeof value!=='string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) fail(400,'Файл отсутствует или имеет неверный формат.');
    const content=Buffer.from(value,'base64');
    if(!content.length || content.length>maxBytes || content.toString('base64')!==value) fail(400,errorMessage);
    return content;
}

function messageAttachments(input) {
    if(input==null) return [];
    if(!Array.isArray(input) || input.length>10) fail(400,'К одному сообщению можно прикрепить не более 10 файлов.');
    let total=0;
    return input.map(file=>{
        const name=field(file?.name,240);
        if(/[\\/\x00-\x1f]/.test(name)) fail(400,'Недопустимое имя файла.');
        const contentType=String(file?.type||'application/octet-stream').toLowerCase();
        if(!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(contentType)) fail(400,'Не удалось определить тип файла.');
        const content=decodeUpload(file?.content,10*1024*1024,'Размер одного файла не должен превышать 10 МБ.');
        total+=content.length;
        if(total>10*1024*1024) fail(400,'Общий размер вложений не должен превышать 10 МБ.');
        return {name,contentType,content,size:content.length};
    });
}

function deadlineTime(date, value) {
    if (value == null || value === '') return null;
    if (!date) fail(400,'Для времени срока укажите дату.');
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) fail(400,'Проверьте время срока.');
    return value;
}

function createApi(pool, adapters, publicOrigin) {
    const securePublicOrigin = publicOrigin?.startsWith('https://');
    const router = express.Router();
    const aiWindows = new Map();
    function limitAssistantRequests(userId) {
        const now=Date.now();
        let window=aiWindows.get(userId);
        if(!window||now-window.startedAt>=60_000) {window={startedAt:now,count:0};aiWindows.set(userId,window);}
        if(window.count>=10) fail(429,'Слишком много запросов к ИИ. Попробуйте через минуту.');
        window.count++;
        if(aiWindows.size>1000) for(const [id,item] of aiWindows) if(now-item.startedAt>=60_000) aiWindows.delete(id);
    }
    const add = (method, path, handler) => router[method](path, (req, res, next) =>
        Promise.resolve().then(() => handler(req, res)).catch(next));
    const one = async (db, sql, args) => (await db.query(sql, args)).rows[0];
    const list = async (res, sql, args) => res.json((await pool.query(sql, args)).rows);
    async function matter(db, id, user, taskAccess = false) {
        const row = await one(db, 'SELECT m.* FROM matter m WHERE m.id=$1 AND ($3::boolean OR ' + scope('m', 2) + ')', [id,user.id,taskAccess && user.role==='admin']);
        if (!row) fail(404, 'Дело недоступно.');
        return row;
    }
    async function task(db, id, user, lock = false) {
        const row = await one(db, 'SELECT t.*, t.due_on::text AS due_on, m.lead_id FROM task t JOIN matter m ON m.id=t.matter_id WHERE t.id=$1 AND ' +
            '($3::boolean OR (' + scope('m', 2) + ' AND t.owner_id=$2))' + (lock ? ' FOR UPDATE OF t' : ''), [id,user.id,user.role==='admin']);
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
        if (owner !== user.id && !manager(user,m)) fail(403,'Назначение доступно администратору.');
        if(manager(user,m)) await db.query('INSERT INTO matter_member VALUES($1,$2) ON CONFLICT DO NOTHING',[m.id,owner]);
        await eligible(db,m,owner);
        const row = await one(db,`INSERT INTO task(matter_id,owner_id,title,starts_on,due_on,priority,due_time,calendar_color)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [m.id,owner,field(body.title),body.startsOn || null,body.dueOn || null,body.priority || 'normal',deadlineTime(body.dueOn,body.dueTime),calendarColor(body.calendarColor)]);
        await record(db,user,row);
        await assigned(db,row);
        return row;
    }
    async function conversation(id,user) {
        const row = await one(pool,`SELECT c.* FROM conversation c LEFT JOIN task t ON c.task_id=t.id
            LEFT JOIN matter m ON m.id=t.matter_id
            WHERE c.id=$1 AND ((c.kind='task' AND ($3::boolean OR (${scope('m',2)} AND t.owner_id=$2))) OR (c.kind<>'task' AND EXISTS (
            SELECT 1 FROM conversation_member cm WHERE cm.conversation_id=c.id AND cm.staff_id=$2)))`,[id,user.id,user.role==='admin']);
        if (!row) fail(404,'Чат недоступен.');
        return row;
    }

    const parseJson=express.json({limit:'7mb'});
    const parseChatJson=express.json({limit:'14mb'});
    router.use((req,res,next)=>(req.method==='POST'&&/^\/conversations\/\d+\/messages$/.test(req.path)?parseChatJson:parseJson)(req,res,next));
    router.use((req,res,next) => {
        res.set('Cache-Control','no-store');
        if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.headers.origin &&
            req.headers.origin !== (publicOrigin || req.protocol + '://' + req.get('host'))) return res.sendStatus(403);
        next();
    });
    add('post','/registration',async(req,res)=>{
        const email=field(req.body.email).toLowerCase();
        const name=field(req.body.name);
        const password=field(req.body.password,256);
        const role=req.body.role;
        if(!['lawyer','assistant'].includes(role) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400,'Проверьте почту и роль.');
        if(password.length<8) fail(400,'Пароль должен содержать не менее 8 символов.');
        if(await one(pool,'SELECT id FROM staff WHERE email=$1',[email])) fail(409,'Аккаунт с такой почтой уже существует.');
        if(!await one(pool,"SELECT id FROM staff WHERE role='admin'")) fail(503,'Администратор ещё не настроен.');
        const row=await one(pool,`INSERT INTO registration_request(email,name,password,role) VALUES($1,$2,$3,$4)
            ON CONFLICT(email) DO NOTHING RETURNING id`,[email,name,hash(password),role]);
        if(!row) fail(409,'Заявка с этой почтой уже существует. Проверьте её статус при входе.');
        res.status(202).json({message:'Заявка отправлена администратору. Пока она на рассмотрении, войти нельзя.'});
    });
    add('post','/sessions',async (req,res) => {
        const email = field(req.body.email).toLowerCase();
        const password = field(req.body.password,256);
        const user = await one(pool,'SELECT * FROM staff WHERE email=$1',[email]);
        if(!user) {
            const request=await one(pool,'SELECT password,status FROM registration_request WHERE email=$1',[email]);
            if(request && verify(password,request.password)) {
                if(request.status==='pending') fail(403,'Ваша заявка ожидает подтверждения администратора.');
                if(request.status==='rejected') fail(403,'Администратор отклонил вашу регистрацию.');
            }
        }
        if (!user || !verify(password,user.password)) fail(401,'Неверная почта или пароль.');
        const token = randomBytes(32).toString('hex');
        await pool.query("INSERT INTO session VALUES($1,$2,now()+interval '12 hours')",[digest(token),user.id]);
        res.cookie('lawan_session',token,{httpOnly:true,sameSite:'lax',secure:securePublicOrigin || req.secure,maxAge:43200000,path:'/'}).sendStatus(204);
    });
    router.use((req,res,next) => {
        const token = /(?:^|;\s*)lawan_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
        if (!token) return res.sendStatus(401);
        req.sessionToken = digest(token);
        one(pool,`SELECT s.id,s.name,s.role,s.email,(s.avatar IS NOT NULL) AS has_avatar FROM session x JOIN staff s ON s.id=x.staff_id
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
    const profileAttempts = new Map();
    add('get','/me/avatar',async(req,res)=>{
        const row=await one(pool,'SELECT avatar,avatar_type FROM staff WHERE id=$1',[req.user.id]);
        if(!row?.avatar || !['image/jpeg','image/png','image/webp'].includes(row.avatar_type)) return res.sendStatus(404);
        res.set('Content-Type',row.avatar_type).set('X-Content-Type-Options','nosniff').send(row.avatar);
    });
    add('patch','/me',async(req,res)=>{
        const body=req.body;
        const name=field(body.name,200), email=field(body.email,200).toLowerCase();
        if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400,'Проверьте почту.');
        const newPassword=body.newPassword ? field(body.newPassword,256) : '';
        if(newPassword && newPassword.length<12) fail(400,'Новый пароль — не менее 12 символов.');
        let avatar;
        if(body.avatar===null) avatar=null;
        else if(body.avatar!==undefined) {
            if(typeof body.avatar!=='string' || body.avatar.length>700000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.avatar)) fail(400,'Некорректный аватар.');
            avatar=Buffer.from(body.avatar,'base64');
            if(avatar.length>512000 || avatar.length<33 || avatar.subarray(0,8).toString('hex')!=='89504e470d0a1a0a' || avatar.toString('ascii',12,16)!=='IHDR' || avatar.readUInt32BE(16)>512 || avatar.readUInt32BE(20)>512 || !avatar.readUInt32BE(16) || !avatar.readUInt32BE(20)) fail(400,'Выберите корректное изображение.');
        }
        try {
            await transaction(pool,async db=>{
                const row=await one(db,'SELECT email,password FROM staff WHERE id=$1 FOR UPDATE',[req.user.id]);
                if(!row) fail(401,'Войдите снова.');
                const sensitive=email!==row.email || !!newPassword;
                if(sensitive) {
                    const now=Date.now();
                    for(const [id,v] of profileAttempts) if(now-v.start>=600000) profileAttempts.delete(id);
                    const attempts=profileAttempts.get(req.user.id)||{start:now,count:0};
                    if(attempts.count>=5) fail(429,'Повторите попытку через 10 минут.');
                    attempts.count++;profileAttempts.set(req.user.id,attempts);
                    if(!verify(field(body.currentPassword,256),row.password)) fail(403,'Неверный текущий пароль.');
                    profileAttempts.delete(req.user.id);
                }
                await db.query('UPDATE staff SET name=$1,email=$2,password=$3 WHERE id=$4',[name,email,newPassword?hash(newPassword):row.password,req.user.id]);
                if(avatar!==undefined) await db.query('UPDATE staff SET avatar=$1,avatar_type=$2 WHERE id=$3',[avatar,avatar===null?null:'image/png',req.user.id]);
                if(sensitive) await db.query('DELETE FROM session WHERE staff_id=$1 AND token<>$2',[req.user.id,req.sessionToken]);
            });
        } catch(error) {if(error.code==='23505') fail(409,'Эта почта уже используется.');throw error;}
        res.sendStatus(204);
    });
    add('get','/staff',(req,res)=>list(res,'SELECT id,name,role,skills,avatar IS NOT NULL AS has_avatar FROM staff ORDER BY name'));
    add('get','/staff/:id/profile',async(req,res)=>{
        const person=await one(pool,'SELECT id,name,role,skills,avatar IS NOT NULL AS has_avatar FROM staff WHERE id=$1',[req.params.id]);
        if(!person) fail(404,'Сотрудник не найден.');
        const matters=(await pool.query(`SELECT m.id,m.title,c.name AS client_name,
            CASE WHEN m.lead_id=$1 THEN 'Ответственный за дело' ELSE 'Участник команды' END AS relation
            FROM matter m JOIN client c ON c.id=m.client_id
            WHERE (m.lead_id=$1 OR EXISTS(SELECT 1 FROM matter_member target WHERE target.matter_id=m.id AND target.staff_id=$1))
              AND ($2::boolean OR m.lead_id=$3 OR EXISTS(SELECT 1 FROM matter_member viewer WHERE viewer.matter_id=m.id AND viewer.staff_id=$3))
            ORDER BY m.title`,[person.id,req.user.role==='admin',req.user.id])).rows;
        res.json({...person,matters});
    });
    add('get','/staff/:id/avatar',async(req,res)=>{
        const row=await one(pool,'SELECT avatar,avatar_type FROM staff WHERE id=$1',[req.params.id]);
        if(!row?.avatar || !['image/jpeg','image/png','image/webp'].includes(row.avatar_type)) fail(404,'Фотография не найдена.');
        res.set('Content-Type',row.avatar_type).set('X-Content-Type-Options','nosniff').send(row.avatar);
    });
    add('put','/staff/me/avatar',async(req,res)=>{
        const type=String(req.body.type||'').toLowerCase();
        if(!['image/jpeg','image/png','image/webp'].includes(type)) fail(400,'Фото должно быть в формате JPG, PNG или WebP.');
        const content=decodeUpload(req.body.content,2*1024*1024,'Размер фото не должен превышать 2 МБ.');
        const detected = content.subarray(0,8).toString('hex')==='89504e470d0a1a0a' ? 'image/png' :
            content.subarray(0,3).toString('hex')==='ffd8ff' ? 'image/jpeg' :
            content.toString('ascii',0,4)==='RIFF' && content.toString('ascii',8,12)==='WEBP' ? 'image/webp' : null;
        if(detected!==type) fail(400,'Формат фотографии не соответствует содержимому.');
        await pool.query('UPDATE staff SET avatar=$2,avatar_type=$3 WHERE id=$1',[req.user.id,content,type]);
        res.sendStatus(204);
    });
    add('patch','/registration/:id',async(req,res)=>{
        if(req.user.role!=='admin') fail(403,'Решение принимает администратор.');
        const status=req.body.status;
        if(!['approved','rejected'].includes(status)) fail(400,'Некорректное решение.');
        await transaction(pool,async db=>{
            const request=await one(db,'SELECT * FROM registration_request WHERE id=$1 FOR UPDATE',[req.params.id]);
            if(!request || request.status!=='pending') fail(409,'Заявка уже обработана.');
            if(status==='approved') await db.query('INSERT INTO staff(email,name,password,role) VALUES($1,$2,$3,$4)',[request.email,request.name,request.password,request.role]);
            await db.query('UPDATE registration_request SET status=$2,decided_at=now() WHERE id=$1',[request.id,status]);
        });
        res.sendStatus(204);
    });
    add('get','/clients',(req,res)=>list(res,`SELECT c.id,c.name,CASE WHEN $2 OR EXISTS (SELECT 1 FROM matter m WHERE m.client_id=c.id AND ${scope('m',1)}) THEN c.category ELSE '' END AS category,CASE WHEN $2 OR EXISTS (SELECT 1 FROM matter m WHERE m.client_id=c.id AND ${scope('m',1)}) THEN c.contact ELSE '' END AS contact FROM client c WHERE $2 OR $3 OR EXISTS (
        SELECT 1 FROM matter m WHERE m.client_id=c.id AND ${scope('m',1)}) ORDER BY c.name`,
    [req.user.id,req.user.role==='admin',req.user.role==='lawyer']));
    add('post','/clients',async(req,res)=>{
        if (req.user.role!=='admin') fail(403,'Нет доступа к созданию клиента.');
        res.status(201).json(await one(pool,'INSERT INTO client(name,category,contact) VALUES($1,$2,$3) RETURNING *',
            [field(req.body.name),String(req.body.category||'').slice(0,200),String(req.body.contact||'').slice(0,500)]));
    });
    add('get','/matters',(req,res)=>list(res,`SELECT m.*,c.name AS client_name,s.name AS lead_name, (SELECT string_agg(DISTINCT worker.name, ', ' ORDER BY worker.name) FROM staff worker JOIN matter_member mm ON mm.staff_id=worker.id WHERE mm.matter_id=m.id AND worker.role IN ('lawyer','assistant')) AS responsible_names
        FROM matter m JOIN client c ON c.id=m.client_id JOIN staff s ON s.id=m.lead_id
        WHERE ($2::boolean OR ${scope('m',1)}) ORDER BY m.id`,[req.user.id,req.user.role==='admin' && req.query.tasks==='1']));
    add('post','/matters',async(req,res)=>{
        if (!['admin','lawyer'].includes(req.user.role)) fail(403,'Нет доступа к созданию дела.');
        const row = await transaction(pool,async db=>{
            const leadId = req.user.id;
            if (!await one(db,'SELECT id FROM client WHERE id=$1',[req.body.clientId])) fail(400,'Выберите клиента.');
            const m=await one(db,'INSERT INTO matter(client_id,lead_id,title,description) VALUES($1,$2,$3,$4) RETURNING *',
                [req.body.clientId,leadId,field(req.body.title),String(req.body.description||'').slice(0,4000)]);
            for (const id of new Set([req.user.id,leadId])) await db.query('INSERT INTO matter_member VALUES($1,$2)',[m.id,id]);
            return m;
        });
        res.status(201).json(row);
    });
    add('get','/matters/:id/team',async(req,res)=>{
        const m=await matter(pool,req.params.id,req.user,req.query.tasks==='1');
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
        WHERE ($2::boolean OR (${scope('m',1)} AND t.owner_id=$1)) ORDER BY t.id`,[req.user.id,req.user.role==='admin']));
    add('post','/tasks',async(req,res)=>{
        const row=await transaction(pool,async db=>insertTask(db,req.user,await matter(db,req.body.matterId,req.user,true),req.body));
        res.status(201).json(row);
    });
    add('patch','/tasks/:id',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const old=await task(db,req.params.id,req.user,true);
            if (old.version !== req.body.version) fail(409,'Задача обновилась. Обновите страницу.');
            const owner=Number(req.body.ownerId ?? old.owner_id);
            if (!manager(req.user,old) && (old.owner_id !== req.user.id || owner !== old.owner_id)) fail(403,'Нет доступа к изменению задачи.');
            const m=await matter(db,old.matter_id,req.user,true);
            if(manager(req.user,m)) await db.query('INSERT INTO matter_member VALUES($1,$2) ON CONFLICT DO NOTHING',[m.id,owner]);
            await eligible(db,m,owner);
            const date=Object.hasOwn(req.body,'dueOn') ? req.body.dueOn || null : old.due_on;
            const time=Object.hasOwn(req.body,'dueTime') ? deadlineTime(date,req.body.dueTime) : date ? old.due_time : null;
            const next=await one(db,`UPDATE task SET status=$2,owner_id=$3,version=version+1,
                schedule_revision=schedule_revision+CASE WHEN owner_id<>$3 OR
                    ($2='done')<>(status='done') OR due_on IS DISTINCT FROM $4::date OR due_time IS DISTINCT FROM $5::time THEN 1 ELSE 0 END,
                due_on=$4::date,due_time=$5::time,calendar_color=$6 WHERE id=$1 RETURNING *`,[old.id,req.body.status ?? old.status,owner,
                date,time,Object.hasOwn(req.body,'calendarColor') ? calendarColor(req.body.calendarColor) : old.calendar_color]);
            await record(db,req.user,next);
            if(owner!==old.owner_id) await assigned(db,next);
            return next;
        });
        res.json(row);
    });
    add('post','/tasks/:id/auto-assign',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const current=await task(db,req.params.id,req.user,true);
            const m=await matter(db,current.matter_id,req.user,true);
            if(!manager(req.user,m)) fail(403,'Назначение доступно администратору.');
            if(current.version!==req.body.version) fail(409,'Задача обновилась. Обновите страницу.');
            if(current.status==='done') fail(400,'Завершённая задача не назначается.');
            const candidate=await one(db,`SELECT s.id,s.name,
                (SELECT count(*) FROM unnest(s.skills) skill WHERE skill<>'' AND
                    strpos(lower($2||' '||$3),lower(skill))>0)::int AS matches,
                (SELECT count(*) FROM task t WHERE t.owner_id=s.id AND t.status<>'done' AND t.id<>$4)::int AS workload
                FROM staff s JOIN matter_member mm ON mm.staff_id=s.id
                WHERE mm.matter_id=$1 AND s.role='lawyer' ORDER BY matches DESC,workload,s.id LIMIT 1`,
                [m.id,m.title,m.description+' '+current.title,current.id]);
            if(!candidate) fail(400,'В команде дела нет доступных юристов.');
            if(candidate.matches===0) fail(409,'Нет совпадений по опыту. Выберите исполнителя вручную.');
            if(candidate.id===current.owner_id) return {task:current,candidate};
            const next=await one(db,`UPDATE task SET owner_id=$2,version=version+1,schedule_revision=schedule_revision+1
                WHERE id=$1 RETURNING *`,[current.id,candidate.id]);
            await record(db,req.user,{...next,assignment_rule:'experience_and_workload',candidate});
            await assigned(db,next);
            return {task:next,candidate};
        });
        res.json(row);
    });
    add('get','/tasks/:id/dependencies',async(req,res)=>{
        const t=await task(pool,req.params.id,req.user);
        await list(res,`SELECT p.id,p.title,p.status FROM task_dependency d JOIN task p ON p.id=d.depends_on
            WHERE d.task_id=$1 ORDER BY p.id`,[t.id]);
    });
    for(const method of ['put','delete']) add(method,'/tasks/:id/dependencies/:dependency',async(req,res)=>{
        await transaction(pool,async db=>{
            const current=await task(db,req.params.id,req.user);
            if(!manager(req.user,current) && current.owner_id!==req.user.id) fail(403,'Нет доступа к изменению задачи.');
            const prerequisite=await task(db,req.params.dependency,req.user);
            if(current.matter_id!==prerequisite.matter_id || current.id===prerequisite.id)
                fail(400,'Выберите другую задачу из этого дела.');
            await db.query('SELECT id FROM matter WHERE id=$1 FOR UPDATE',[current.matter_id]);
            if(method==='delete') {
                await db.query('DELETE FROM task_dependency WHERE task_id=$1 AND depends_on=$2',[current.id,prerequisite.id]);
                return;
            }
            if(await one(db,`WITH RECURSIVE chain(id) AS (
                SELECT $1::int UNION SELECT d.depends_on FROM task_dependency d JOIN chain c ON c.id=d.task_id
            ) SELECT id FROM chain WHERE id=$2`,[prerequisite.id,current.id]))
                fail(409,'Эта зависимость образует цикл.');
            await db.query('INSERT INTO task_dependency VALUES($1,$2) ON CONFLICT DO NOTHING',[current.id,prerequisite.id]);
        });
        res.sendStatus(204);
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
        res.status(201).json(await one(pool,'INSERT INTO calendar_event(matter_id,title,starts_at,ends_at,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *',
            [req.body.matterId,field(req.body.title),req.body.startsAt,req.body.endsAt,req.user.id]));
    });
    for (const method of ['patch','delete']) add(method,'/events/:id',async(req,res)=>{
        const row=await one(pool,'SELECT * FROM calendar_event WHERE id=$1',[req.params.id]);
        if(!row) fail(404,'Событие недоступно.');
        const m=await matter(pool,row.matter_id,req.user);
        if(!manager(req.user,m) && row.created_by!==req.user.id) fail(403,'Изменить событие может автор или администратор.');
        if(method==='delete') {
            await pool.query('DELETE FROM calendar_event WHERE id=$1',[row.id]);
            return res.sendStatus(204);
        }
        res.json(await one(pool,'UPDATE calendar_event SET title=$2,starts_at=$3,ends_at=$4 WHERE id=$1 RETURNING *',
            [row.id,field(req.body.title),req.body.startsAt,req.body.endsAt]));
    });
    add('get','/conversations',(req,res)=>list(res,`SELECT c.*, (SELECT count(*) FROM message x
        WHERE x.conversation_id=c.id AND x.id>cm.last_read AND x.staff_id IS DISTINCT FROM $1)::int AS unread
        , (SELECT count(*) FROM conversation_member members WHERE members.conversation_id=c.id)::int AS member_count
        FROM conversation c JOIN conversation_member cm ON cm.conversation_id=c.id
        WHERE cm.staff_id=$1 AND (c.kind<>'task' OR EXISTS(SELECT 1 FROM staff s WHERE s.id=$1 AND s.role='admin') OR EXISTS(SELECT 1 FROM task t JOIN matter m ON m.id=t.matter_id WHERE t.id=c.task_id AND t.owner_id=$1)) ORDER BY c.id DESC`,[req.user.id]));
    add('post','/conversations',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const {kind}=req.body;
            const ids=Array.isArray(req.body.members)?[...new Set(req.body.members.map(Number).filter(id=>id!==req.user.id))]:[];
            if(!['direct','group','assistant'].includes(kind) || (kind==='direct' && ids.length!==1) ||
                (kind==='group' && (ids.length<1 || ids.length>30)) || (kind==='assistant' && ids.length)) fail(400,'Проверьте тип и участников чата.');
            if(kind==='assistant' && !adapters.ai) fail(503,'Помощник отключён.');
            if(ids.some(id=>!Number.isSafeInteger(id)||id<1)) fail(400,'Проверьте список участников.');
            const people=ids.length?(await db.query('SELECT id,name FROM staff WHERE id=ANY($1::int[])',[ids])).rows:[];
            if(people.length!==ids.length) fail(400,'Один или несколько участников не найдены.');
            const peer=kind==='direct'?people[0]:null;
            const key=kind==='direct'?[req.user.id,...ids].sort((a,b)=>a-b).join(':'):kind==='assistant'?'ai:'+req.user.id:null;
            const title=kind==='assistant'?'ИИ-помощник':kind==='direct'?peer.name:(String(req.body.title||'').trim().slice(0,120)||people.map(person=>person.name).join(', '));
            const c=await one(db,`INSERT INTO conversation(title,kind,direct_key) VALUES($1,$2,$3)
                ON CONFLICT(direct_key) DO UPDATE SET direct_key=EXCLUDED.direct_key RETURNING *`,
            [title,kind,key]);
            for(const id of [req.user.id,...ids]) await db.query('INSERT INTO conversation_member(conversation_id,staff_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[c.id,id]);
            return c;
        });
        res.status(201).json(row);
    });
    add('get','/conversations/:id',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        const members=(await pool.query(`SELECT s.id,s.name,s.role,s.avatar IS NOT NULL AS has_avatar
            FROM staff s JOIN conversation_member cm ON cm.staff_id=s.id WHERE cm.conversation_id=$1 ORDER BY s.name`,[c.id])).rows;
        res.json({...c,members});
    });
    add('get','/conversations/:id/messages',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        await list(res,`SELECT recent.*,s.name,COALESCE((SELECT json_agg(json_build_object(
            'id',a.id,'name',a.name,'type',a.content_type,'size',a.size) ORDER BY a.id)
            FROM message_attachment a WHERE a.message_id=recent.id),'[]'::json) AS attachments
            FROM (SELECT x.* FROM message x WHERE x.conversation_id=$1 AND ($2::bigint IS NULL OR x.id<$2)
            AND NOT EXISTS (SELECT 1 FROM message_hidden_for hidden WHERE hidden.message_id=x.id AND hidden.staff_id=$3)
            ORDER BY x.id DESC LIMIT 100) recent LEFT JOIN staff s ON s.id=recent.staff_id ORDER BY recent.id`,
        [c.id,req.query.before || null,req.user.id]);
    });
    add('get','/conversations/:id/messages/:messageId/readers',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        if(c.kind!=='group') fail(400,'Отметки о прочтении доступны в групповых чатах.');
        const message=await one(pool,'SELECT id,staff_id FROM message WHERE id=$1 AND conversation_id=$2',[req.params.messageId,c.id]);
        if(!message) fail(404,'Сообщение не найдено.');
        const readers=(await pool.query(`SELECT s.id,s.name,s.avatar IS NOT NULL AS has_avatar,r.read_at
            FROM message_read_receipt r JOIN staff s ON s.id=r.staff_id
            JOIN conversation_member cm ON cm.staff_id=s.id AND cm.conversation_id=$2
            WHERE r.message_id=$1 AND r.staff_id<>COALESCE($3,0) ORDER BY r.read_at,s.name`,
        [message.id,c.id,message.staff_id])).rows;
        res.json(readers);
    });
    add('patch','/conversations/:id/messages/:messageId',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        const body=field(req.body.body,4000);
        const row=await one(pool,`UPDATE message SET body=$3,edited_at=now()
            WHERE id=$1 AND conversation_id=$2 AND staff_id=$4 AND deleted_at IS NULL RETURNING *`,
        [req.params.messageId,c.id,body,req.user.id]);
        if(!row) fail(403,'Можно редактировать только своё сообщение.');
        res.json(row);
    });
    add('delete','/conversations/:id/messages/:messageId',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        const scope=req.body?.scope;
        if(!['self','everyone'].includes(scope)) fail(400,'Выберите, где удалить сообщение.');
        await transaction(pool,async db=>{
            const message=await one(db,'SELECT id,staff_id FROM message WHERE id=$1 AND conversation_id=$2',
                [req.params.messageId,c.id]);
            if(!message) fail(404,'Сообщение не найдено.');
            if(scope==='everyone') {
                if(Number(message.staff_id)!==req.user.id) fail(403,'У всех можно удалить только своё сообщение.');
                await db.query('DELETE FROM message_attachment WHERE message_id=$1',[message.id]);
                await db.query('UPDATE message SET body=$2,deleted_at=now() WHERE id=$1',[message.id,'']);
            } else {
                await db.query('INSERT INTO message_hidden_for(message_id,staff_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
                    [message.id,req.user.id]);
            }
        });
        res.sendStatus(204);
    });
    add('get','/conversations/:id/attachments/:attachmentId/content',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        const row=await one(pool,`SELECT a.* FROM message_attachment a JOIN message m ON m.id=a.message_id
            WHERE a.id=$1 AND m.conversation_id=$2`,[req.params.attachmentId,c.id]);
        if(!row) fail(404,'Вложение не найдено.');
        const inline=/^(image\/(jpeg|png|gif|webp)|audio\/(mpeg|mp4|ogg|wav|webm)|video\/(mp4|webm|quicktime))$/.test(row.content_type);
        res.set('Content-Type',inline?row.content_type:'application/octet-stream')
            .set('X-Content-Type-Options','nosniff')
            .set('Content-Disposition',(inline?'inline':'attachment')+'; filename="'+encodeURIComponent(row.name)+'"')
            .send(row.content);
    });
    add('put','/conversations/:id/read',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        if(c.kind==='group') {
            await transaction(pool,async db=>{
                const member=await one(db,'SELECT last_read FROM conversation_member WHERE conversation_id=$1 AND staff_id=$2 FOR UPDATE',[c.id,req.user.id]);
                const target=await one(db,'SELECT id FROM message WHERE id=$1 AND conversation_id=$2',[req.body.messageId,c.id]);
                if(!member||!target) return;
                await db.query(`INSERT INTO message_read_receipt(message_id,staff_id)
                    SELECT m.id,$2 FROM message m WHERE m.conversation_id=$1 AND m.id>$3 AND m.id<=$4
                    AND m.staff_id IS DISTINCT FROM $2 ON CONFLICT(message_id,staff_id) DO NOTHING`,
                [c.id,req.user.id,member.last_read,target.id]);
                await db.query(`UPDATE conversation_member SET last_read=GREATEST(last_read,$3)
                    WHERE conversation_id=$1 AND staff_id=$2`,[c.id,req.user.id,target.id]);
            });
        } else {
            await pool.query(`UPDATE conversation_member SET last_read=GREATEST(last_read,COALESCE(
                (SELECT id FROM message WHERE id=$3 AND conversation_id=$1),0))
                WHERE conversation_id=$1 AND staff_id=$2`,[c.id,req.user.id,req.body.messageId]);
        }
        res.sendStatus(204);
    });
    add('post','/conversations/:id/messages',async(req,res)=>{
        const c=await conversation(req.params.id,req.user);
        const attachments=messageAttachments(req.body.attachments);
        if(attachments.length && ['assistant','task'].includes(c.kind)) fail(400,'Вложения доступны в личных и групповых чатах.');
        const body=typeof req.body.body==='string'?req.body.body.trim():'';
        if(!body && !attachments.length) fail(400,'Напишите сообщение или прикрепите файл.');
        if(body.length>4000) fail(400,'Сообщение должно быть не длиннее 4000 символов.');
        if(c.kind==='assistant' && !body) fail(400,'Для ИИ-чата напишите сообщение текстом.');
        let reply=null;
        if(c.kind==='assistant'&&adapters.ai) {
            limitAssistantRequests(req.user.id);
            const prior=await one(pool,`SELECT COALESCE(json_agg(item ORDER BY item.id),'[]'::json) AS history FROM (
                SELECT x.id,x.staff_id,x.body FROM message x WHERE x.conversation_id=$1 ORDER BY x.id DESC LIMIT 20
            ) item`,[c.id]);
            const history=(prior?.history||[]).reverse().map(item=>({role:item.staff_id?'user':'assistant',content:item.body}));
            const generated=await adapters.ai.reply(body,history);
            if(typeof generated!=='string'||!generated.trim()||generated.length>8000) fail(502,'ИИ вернул некорректный ответ. Попробуйте задать вопрос иначе.');
            reply=generated.trim();
        }
        const row=await transaction(pool,async db=>{
            const replyQuote=typeof req.body.replyQuote==='string'?req.body.replyQuote.trim().slice(0,1000):null;
            const message=await one(db,'INSERT INTO message(conversation_id,staff_id,body,reply_to,reply_quote) VALUES($1,$2,$3,$4,$5) RETURNING *',
                [c.id,req.user.id,body,req.body.replyTo || null,replyQuote||null]);
            for(const file of attachments) await db.query(`INSERT INTO message_attachment(message_id,name,content_type,size,content)
                VALUES($1,$2,$3,$4,$5)`,[message.id,file.name,file.contentType,file.size,file.content]);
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
    add('patch','/folders/:id/drive',async(req,res)=>{
        if(adapters.drive?.mode!=='live') fail(503,'Google Drive работает в локальном режиме.');
        const folder=await one(pool,'SELECT * FROM folder WHERE id=$1',[req.params.id]);
        if(!folder) fail(404,'Папка недоступна.');
        const m=await matter(pool,folder.matter_id,req.user);
        if(!manager(req.user,m)) fail(403,'Настройка доступна администратору.');
        if(typeof req.body.enabled!=='boolean') fail(400,'Укажите состояние синхронизации.');
        await transaction(pool,async db=>{
            await db.query('UPDATE folder SET drive_enabled=$2 WHERE id=$1',[folder.id,req.body.enabled]);
            if(!req.body.enabled) await db.query(`DELETE FROM drive_job j USING document_version v,document d WHERE
                j.version_id=v.id AND v.document_id=d.id AND d.folder_id=$1 AND j.completed_at IS NULL
                AND (j.lease_until IS NULL OR j.lease_until<now())`,[folder.id]);
        });
        res.sendStatus(204);
    });
    async function document(db,id,user) {
        const row=await one(db,`SELECT d.*,m.lead_id FROM document d JOIN matter m ON m.id=d.matter_id
            WHERE d.id=$1 AND ${scope('m',2)}`,[id,user.id]);
        if(!row) fail(404,'Документ недоступен.');
        return row;
    }
    function documentUpload(body) {
        const name=field(body.name,240);
        if(/[\\/\x00-\x1f]/.test(name)) fail(400,'Недопустимое имя файла.');
        if(typeof body.content!=='string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.content)) fail(400,'Файл отсутствует.');
        const content=Buffer.from(body.content,'base64');
        if(!content.length || content.length>5*1024*1024) fail(400,'Размер файла должен быть от 1 байта до 5 МБ.');
        return {name,content};
    }
    async function appendVersion(db,docId,name,content,actor) {
        const row=await one(db,`INSERT INTO document_version(document_id,sequence,content,name,uploaded_by)
            SELECT $1,COALESCE(max(sequence),0)+1,$2,$3,$4 FROM document_version WHERE document_id=$1
            RETURNING id,sequence,name,uploaded_at`,[docId,content,name,actor.id]);
        if(adapters.drive) await adapters.drive.mirror(db,row.id);
        return row;
    }
    add('get','/documents',(req,res)=>list(res,`SELECT d.id,d.name,d.matter_id,d.folder_id,d.task_id,d.uploaded_at,
        octet_length(d.content) AS size,m.title AS matter_title,m.client_id,
        ARRAY(SELECT l.task_id FROM document_task_link l WHERE l.document_id=d.id ORDER BY l.task_id) AS task_ids
        FROM document d JOIN matter m ON m.id=d.matter_id WHERE ${scope('m',1)} ORDER BY d.id DESC`,[req.user.id]));
    add('post','/documents',async(req,res)=>{
        const m=await matter(pool,req.body.matterId,req.user);
        const {name,content}=documentUpload(req.body);
        if(req.body.folderId && !await one(pool,'SELECT id FROM folder WHERE id=$1 AND matter_id=$2',[req.body.folderId,m.id])) fail(400,'Папка относится к другому делу.');
        if(req.body.taskId && !await one(pool,'SELECT id FROM task WHERE id=$1 AND matter_id=$2',[req.body.taskId,m.id])) fail(400,'Задача относится к другому делу.');
        const row=await transaction(pool,async db=>{
            const doc=await one(db,'INSERT INTO document(matter_id,folder_id,task_id,name,content) VALUES($1,$2,$3,$4,$5) RETURNING id,name',
                [m.id,req.body.folderId || null,req.body.taskId || null,name,content]);
            if(req.body.taskId) await db.query('INSERT INTO document_task_link VALUES($1,$2)',[doc.id,req.body.taskId]);
            await appendVersion(db,doc.id,name,content,req.user);
            return doc;
        });
        res.status(201).json(row);
    });
    add('get','/documents/:id/versions',async(req,res)=>{
        const doc=await document(pool,req.params.id,req.user);
        await list(res,`SELECT v.id,v.sequence,v.name,v.uploaded_at,s.name AS actor FROM document_version v
            LEFT JOIN staff s ON s.id=v.uploaded_by WHERE v.document_id=$1 ORDER BY sequence DESC`,[doc.id]);
    });
    add('post','/documents/:id/versions',async(req,res)=>{
        const {name,content}=documentUpload(req.body);
        const row=await transaction(pool,async db=>{
            const doc=await document(db,req.params.id,req.user);
            await db.query('UPDATE document SET name=$2,content=$3 WHERE id=$1',[doc.id,name,content]);
            return appendVersion(db,doc.id,name,content,req.user);
        });
        res.status(201).json(row);
    });
    add('get','/documents/:id/versions/:version/content',async(req,res)=>{
        const doc=await document(pool,req.params.id,req.user);
        const row=await one(pool,'SELECT name,content FROM document_version WHERE document_id=$1 AND id=$2',[doc.id,req.params.version]);
        if(!row) fail(404,'Версия недоступна.');
        res.attachment(row.name).type('application/octet-stream').send(row.content);
    });
    add('put','/documents/:id/task-links/:taskId',async(req,res)=>{
        const doc=await document(pool,req.params.id,req.user);
        const linked=await task(pool,req.params.taskId,req.user);
        if(doc.matter_id!==linked.matter_id) fail(400,'Задача относится к другому делу.');
        await pool.query('INSERT INTO document_task_link VALUES($1,$2) ON CONFLICT DO NOTHING',[doc.id,linked.id]);
        res.sendStatus(204);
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
        const {rows}=await pool.query(`SELECT t.id,t.title,t.status,s.name AS owner,a.completed_at,a.completed_by
            FROM task t JOIN staff s ON s.id=t.owner_id LEFT JOIN LATERAL (
                SELECT x.created_at AS completed_at,u.name AS completed_by
                FROM task_activity x JOIN staff u ON u.id=x.actor_id
                WHERE x.task_id=t.id AND x.snapshot->>'status'='done' ORDER BY x.id LIMIT 1
            ) a ON t.status='done' WHERE t.matter_id=$1 ORDER BY t.id`,[m.id]);
        const output=await adapters.ai.generate(kind,m,rows);
        res.status(201).json(await one(pool,'INSERT INTO ai_artifact(matter_id,staff_id,kind,output) VALUES($1,$2,$3,$4) RETURNING *',
            [m.id,req.user.id,kind,JSON.stringify(output)]));
    });
    add('post','/ai/:id/apply',async(req,res)=>{
        const row=await transaction(pool,async db=>{
            const artifact=await one(db,"SELECT * FROM ai_artifact WHERE id=$1 AND kind='tasks' FOR UPDATE",[req.params.id]);
            if(!artifact) fail(404,'Предложение недоступно.');
            const m=await matter(db,artifact.matter_id,req.user);
            if(!manager(req.user,m)) fail(403,'Применение доступно администратору.');
            if(artifact.applied_task_id) return {id:artifact.applied_task_id};
            const created=await insertTask(db,req.user,m,{title:artifact.output.title,ownerId:req.body.ownerId});
            await db.query('UPDATE ai_artifact SET applied_task_id=$2 WHERE id=$1',[artifact.id,created.id]);
            return created;
        });
        res.json(row);
    });
    add('get','/push/config',(req,res)=>res.json({publicKey:adapters.push?.publicKey || null}));
    add('put','/push/subscription',async(req,res)=>{
        if(!adapters.push?.publicKey) fail(503,'Внешние push-уведомления отключены.');
        const {endpoint,keys}=req.body;
        if(typeof endpoint!=='string' || endpoint.length>2000 || !publicPushEndpoint(endpoint) ||
           !/^[A-Za-z0-9_-]{80,100}={0,2}$/.test(keys?.p256dh||'') || !/^[A-Za-z0-9_-]{20,25}={0,2}$/.test(keys?.auth||''))
            fail(400,'Некорректная подписка.');
        await pool.query(`INSERT INTO push_subscription VALUES($1,$2)
            ON CONFLICT(staff_id) DO UPDATE SET payload=EXCLUDED.payload`,[req.user.id,JSON.stringify({endpoint,keys})]);
        res.sendStatus(204);
    });
    add('delete','/push/subscription',async(req,res)=>{
        await pool.query('DELETE FROM push_subscription WHERE staff_id=$1',[req.user.id]);
        res.sendStatus(204);
    });
    add('get','/notification-preferences',async(req,res)=>{
        res.json(await one(pool,'SELECT email,push FROM notification_preference WHERE staff_id=$1',[req.user.id])
            || {email:false,push:false});
    });
    add('put','/notification-preferences',async(req,res)=>{
        const {email,push}=req.body;
        if(typeof email!=='boolean' || typeof push!=='boolean') fail(400,'Некорректные настройки уведомлений.');
        await pool.query(`INSERT INTO notification_preference VALUES($1,$2,$3)
            ON CONFLICT(staff_id) DO UPDATE SET email=EXCLUDED.email,push=EXCLUDED.push`,[req.user.id,email,push]);
        res.sendStatus(204);
    });
    add('get','/notifications',async(req,res)=>{
        const {rows}=await pool.query(`SELECT n.*,t.title,owner.name AS owner_name FROM notification n JOIN task t ON t.id=n.task_id
        JOIN staff owner ON owner.id=t.owner_id JOIN matter m ON m.id=t.matter_id WHERE n.staff_id=$1 AND ${scope('m',1)}
        AND (n.kind='assigned' OR (t.status<>'done' AND n.revision=t.schedule_revision AND (n.kind<>'due' OR NOT EXISTS (SELECT 1 FROM notification later WHERE later.staff_id=n.staff_id AND later.task_id=n.task_id AND later.revision=n.revision AND later.kind='overdue')))) ORDER BY n.id DESC LIMIT 100`,[req.user.id]);
        if(req.user.role==='admin') {
            const requests=await pool.query("SELECT id,name,email,role,status,created_at,decided_at AS read_at,'registration' AS kind FROM registration_request ORDER BY id DESC");
            rows.unshift(...requests.rows);
        }
        res.json(rows);
    });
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
