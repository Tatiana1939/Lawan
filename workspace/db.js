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
                [role + '@lawan.test', name, hash('lawan-demo'), role, skills]);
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
    });
}

module.exports = { Pool, hash, verify, transaction, bootstrap };
