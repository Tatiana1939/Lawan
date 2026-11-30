const { Pool } = require('pg');
const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function hash(password, salt = randomBytes(16).toString('hex')) {
    return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}

function verify(password, stored) {
    const candidate = hash(password, stored.split(':')[0]);
    return timingSafeEqual(Buffer.from(candidate), Buffer.from(stored));
}

async function transaction(pool, callback) {
    const db = await pool.connect();
    try {
        await db.query('BEGIN');
        const result = await callback(db);
        await db.query('COMMIT');
        return result;
    } catch (error) {
        await db.query('ROLLBACK');
        throw error;
    } finally {
        db.release();
    }
}

async function bootstrap(pool) {
    await transaction(pool, async db => {
        await db.query('SELECT pg_advisory_xact_lock(2098123)');
        await db.query(readFileSync(join(__dirname, 'schema.sql'), 'utf8'));
        if (process.env.LAWAN_DEMO !== 'true') {
            const {LAWAN_ADMIN_EMAIL:email,LAWAN_ADMIN_PASSWORD:password}=process.env;
            if(!email && !password) return;
            if(!email || !password || password.length<12) throw new Error('Для первого администратора задайте почту и пароль от 12 символов.');
            await db.query(`INSERT INTO staff(email,name,password,role)
                SELECT $1,'Администратор Lawan',$2,'admin' WHERE NOT EXISTS (SELECT 1 FROM staff)`,
            [email.toLowerCase(),hash(password)]);
            return;
        }
        const demoPassword = process.env.LAWAN_DEMO_PASSWORD || 'lawan-demo';
        if (process.env.LAWAN_DEMO_PASSWORD && demoPassword.length < 12) {
            throw new Error('LAWAN_DEMO_PASSWORD должен содержать не менее 12 символов.');
        }
        let databaseHost = '';
        try { databaseHost = new URL(process.env.DATABASE_URL).hostname; } catch {}
        if (!['localhost','127.0.0.1','::1'].includes(databaseHost) &&
            (!process.env.LAWAN_DEMO_PASSWORD || demoPassword.length < 12)) {
            throw new Error('Для удалённой демобазы задайте LAWAN_DEMO_PASSWORD длиной не менее 12 символов.');
        }
        const staff = [
            ['admin', 'Мария Волкова', []],
            ['lead', 'Анна Орлова', ['арбитраж']],
            ['lawyer', 'Илья Ковалёв', ['арбитраж','договорное право']],
            ['assistant', 'Софья Белова', ['документы']]
        ];
        const { rows: existing } = await db.query('SELECT id FROM staff LIMIT 1');
        if (existing.length) return;
        const ids = {};
        for (const [role, name, skills] of staff) {
            const { rows } = await db.query('INSERT INTO staff(email,name,password,role,skills) VALUES($1,$2,$3,$4,$5) RETURNING id',
                [role + '@lawan.test', name, hash(demoPassword), role, skills]);
            ids[role] = rows[0].id;
        }
        for (const [name, category, title, tasks] of [
            ['Северный контур','Коммерческие организации','Взыскание задолженности',[
                ['Проверить расчёт задолженности','todo',-2,'high'],
                ['Подготовить проект претензии','doing',1,'high'],
                ['Собрать переписку с контрагентом','done',-1,'normal']
            ]],
            ['Бюро «Маяк»','Коммерческие организации','Сопровождение переговоров',[
                ['Согласовать дату встречи','todo',2,'normal'],
                ['Подготовить вопросы к встрече','doing',3,'normal']
            ]]
        ]) {
            const { rows: [client] } = await db.query('INSERT INTO client(name,category) VALUES($1,$2) RETURNING id',[name,category]);
            const { rows: [matter] } = await db.query('INSERT INTO matter(client_id,lead_id,title) VALUES($1,$2,$3) RETURNING id',[client.id,ids.lead,title]);
            for (const id of Object.values(ids)) {
                await db.query('INSERT INTO matter_member VALUES($1,$2)',[matter.id,id]);
            }
            for (const [title, status, offset, priority] of tasks) {
                await db.query(`INSERT INTO task(matter_id,owner_id,title,status,starts_on,due_on,priority)
                    VALUES($1,$2,$3,$4,CURRENT_DATE-3,CURRENT_DATE+$5::int,$6)`,[matter.id,ids.lawyer,title,status,offset,priority]);
            }
        }
        const {rows:[matter]}=await db.query("SELECT id FROM matter WHERE title='Взыскание задолженности' LIMIT 1");
        const {rows:[task]}=await db.query("SELECT id,title FROM task WHERE matter_id=$1 ORDER BY id LIMIT 1",[matter.id]);
        const members=Object.values(ids);
        const group=await db.query("INSERT INTO conversation(title,kind) VALUES('Обсуждение дела: Взыскание задолженности','group') RETURNING id");
        for(const id of members) await db.query('INSERT INTO conversation_member(conversation_id,staff_id) VALUES($1,$2)',[group.rows[0].id,id]);
        for(const [staffId,body,minutesAgo] of [
            [ids.lead,'Проверим расчёт задолженности и подготовим проект претензии.',35],
            [ids.lawyer,'Начал проверку. Соберу переписку и сверю сумму по документам.',22],
            [ids.assistant,'Черновик претензии подготовлю после сверки расчёта.',10]
        ]) await db.query('INSERT INTO message(conversation_id,staff_id,body,sent_at) VALUES($1,$2,$3,now()-$4::int*interval \'1 minute\')',
            [group.rows[0].id,staffId,body,minutesAgo]);
        const taskChat=await db.query('INSERT INTO conversation(title,kind,task_id) VALUES($1,\'task\',$2) RETURNING id',[task.title,task.id]);
        for(const id of members) await db.query('INSERT INTO conversation_member(conversation_id,staff_id) VALUES($1,$2)',[taskChat.rows[0].id,id]);
        await db.query('INSERT INTO message(conversation_id,staff_id,body) VALUES($1,$2,$3)',
            [taskChat.rows[0].id,ids.lead,'Здесь можно обсудить ход выполнения задачи.']);
        for(const id of members) {
            const assistantChat=await db.query("INSERT INTO conversation(title,kind,direct_key) VALUES('ИИ-помощник','assistant',$1) RETURNING id",['ai:'+id]);
            await db.query('INSERT INTO conversation_member(conversation_id,staff_id) VALUES($1,$2)',[assistantChat.rows[0].id,id]);
        }
        await db.query(`INSERT INTO calendar_event(matter_id,title,starts_at,ends_at,created_by) VALUES
            ($1,'Проверить срок по делу',(CURRENT_DATE+1)::date+time '11:00',(CURRENT_DATE+1)::date+time '11:30',$2),
            ($1,'Встреча по проекту претензии',(CURRENT_DATE+3)::date+time '15:00',(CURRENT_DATE+3)::date+time '16:00',$2)`,
        [matter.id,ids.lead]);
    });
}

module.exports = { Pool, hash, verify, transaction, bootstrap };
