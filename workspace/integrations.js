const {transaction}=require('./db');
const {liveAI,liveDrive,liveEmail,livePush}=require('./live-adapters');
const {createCalendarProvider, syncCalendar}=require('./calendar');

function createAdapters(env = process.env) {
    function choose(key, adapter, live) {
        const configuredProvider=(env.PROVIDER||'gigachat').toLowerCase();
        const mode = env['LAWAN_' + key] || (key==='AI'&&env.GIGACHAT_CREDENTIALS&&configuredProvider==='gigachat'?'live':'stub');
        if (mode === 'stub') return adapter;
        if (mode === 'off') return null;
        if (mode === 'live') return live(env);
        throw new Error('Unsupported integration mode for ' + key + ': ' + mode);
    }
    const delivery = async () => true;
    return {
        calendar: createCalendarProvider(env),
        drive: choose('DRIVE', {
            async mirror(tx,versionId) {
                await tx.query('INSERT INTO drive_stub_copy(document_version_id) VALUES($1) ON CONFLICT DO NOTHING',[versionId]);
            }
        },liveDrive),
        email: choose('EMAIL',delivery,liveEmail),
        push: choose('PUSH',delivery,livePush),
        ai: choose('AI', {
            async generate(kind, matter, tasks) {
                const completed = tasks.filter(task => task.status === 'done');
                if (kind === 'brief') return {
                    text: matter.title + '. ' + (matter.description || 'Описание дела пока не заполнено.') +
                        ' Выполнено задач: ' + completed.length + ' из ' + tasks.length + '.',
                    taskIds: tasks.map(task => task.id)
                };
                if (kind === 'report') return {
                    text: completed.map(task => 'Выполнено: ' + task.title + (task.completed_by ? ' · ' + task.completed_by : ' · исполнитель: ' + task.owner)).join('\n') || 'Выполненных задач пока нет.',
                    taskIds: completed.map(task => task.id)
                };
                return {
                    title: 'Проверить следующие шаги по делу',
                    text: 'Сверить открытые задачи, проверить сроки и подготовить план дальнейшей работы.',
                    taskIds: tasks.filter(task => task.status !== 'done').map(task => task.id)
                };
            },
            async reply() {
                return 'Локальный помощник. Откройте карточку дела, чтобы сформировать справку или план задач на основе данных Lawan.';
            }
        },liveAI)
    };
}

async function scanDeadlines(db, adapters) {
    await db.query(`INSERT INTO notification(staff_id,task_id,kind,revision)
        SELECT recipient.id,t.id,
            CASE WHEN (t.due_on + COALESCE(t.due_time,time '23:59:59')) < LOCALTIMESTAMP THEN 'overdue' ELSE 'due' END,t.schedule_revision
        FROM task t JOIN staff recipient ON recipient.id=t.owner_id OR recipient.role='admin'
        WHERE t.status <> 'done' AND t.due_on IS NOT NULL
          AND (t.due_on + COALESCE(t.due_time,time '23:59:59')) <= LOCALTIMESTAMP + interval '24 hours'
        ON CONFLICT DO NOTHING`);
    for (const channel of ['email', 'push']) {
        if (!adapters[channel]) continue;
        const { rows } = await db.query(`SELECT n.id FROM notification n JOIN notification_preference p ON p.staff_id=n.staff_id
            JOIN task t ON t.id=n.task_id
            WHERE CASE WHEN $1='email' THEN p.email ELSE p.push END
            AND (n.kind='assigned' OR (t.status<>'done' AND n.revision=t.schedule_revision AND (n.kind<>'due' OR NOT EXISTS (SELECT 1 FROM notification later WHERE later.staff_id=n.staff_id AND later.task_id=n.task_id AND later.revision=n.revision AND later.kind='overdue'))))
            AND NOT EXISTS (SELECT 1 FROM delivery_retry r WHERE r.notification_id=n.id AND r.channel=$1 AND r.available_at>now())
            AND NOT EXISTS (SELECT 1 FROM integration_delivery d WHERE d.notification_id=n.id AND d.channel=$1)
            ORDER BY n.id LIMIT 100`, [channel]);
        for (const notification of rows) {
            await transaction(db,async tx=>{
                const {rows:[active]}=await tx.query(`SELECT n.id FROM notification n JOIN notification_preference p ON p.staff_id=n.staff_id
                    JOIN task t ON t.id=n.task_id WHERE n.id=$2
                    AND CASE WHEN $1='email' THEN p.email ELSE p.push END
                    AND (n.kind='assigned' OR (t.status<>'done' AND n.revision=t.schedule_revision AND (n.kind<>'due' OR NOT EXISTS (SELECT 1 FROM notification later WHERE later.staff_id=n.staff_id AND later.task_id=n.task_id AND later.revision=n.revision AND later.kind='overdue'))))
                    AND NOT EXISTS (SELECT 1 FROM integration_delivery d WHERE d.notification_id=n.id AND d.channel=$1)
                    FOR UPDATE OF n SKIP LOCKED`,[channel,notification.id]);
                if(!active) return;
                try {
                    const sent=await adapters[channel](tx,active.id);
                    if(sent) {
                        await tx.query('INSERT INTO integration_delivery(channel,notification_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
                            [channel,active.id]);
                        await tx.query('DELETE FROM delivery_retry WHERE notification_id=$1 AND channel=$2',[active.id,channel]);
                        return;
                    }
                } catch(error) { console.error('Доставка уведомления:',channel,active.id,error.code||error.statusCode||'adapter_error'); }
                await tx.query(`INSERT INTO delivery_retry VALUES($1,$2,1,now()+interval '1 minute')
                    ON CONFLICT(notification_id,channel) DO UPDATE SET attempts=delivery_retry.attempts+1,
                    available_at=now()+ LEAST(60,2^LEAST(delivery_retry.attempts,6))*interval '1 minute'`,[active.id,channel]);
            });
        }
    }
}

async function syncConnectedCalendars(db, calendar) {
    if (!calendar) return;
    const { rows } = await db.query('SELECT id,staff_id FROM calendar_connection WHERE mode=$1 ORDER BY id',[calendar.mode]);
    for (const connection of rows) {
        try { await syncCalendar(db,calendar,connection.id,connection.staff_id); }
        catch (error) { console.error('Синхронизация календаря:',connection.id,error.message); }
    }
}

module.exports = { createAdapters, scanDeadlines, syncConnectedCalendars };
