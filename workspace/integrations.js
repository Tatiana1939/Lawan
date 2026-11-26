const {createCalendarProvider, syncCalendar}=require('./calendar');

function localAdapters(db, env = process.env) {
    function choose(key, adapter) {
        const mode = env['LAWAN_' + key] || 'stub';
        if (mode === 'stub') return adapter;
        if (mode === 'off') return null;
        throw new Error('Unsupported integration mode for ' + key + ': ' + mode);
    }
    const delivery = channel => async notificationId => db.query(
        'INSERT INTO integration_delivery(channel,notification_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [channel, notificationId]
    );
    return {
        calendar: createCalendarProvider(env),
        drive: choose('DRIVE', { async mirror(documentId) { return 'local:' + documentId; } }),
        email: choose('EMAIL', delivery('email')),
        push: choose('PUSH', delivery('push')),
        ai: choose('AI', {
            async generate(kind, matter, tasks) {
                const completed = tasks.filter(task => task.status === 'done');
                if (kind === 'brief') return {
                    text: matter.title + '. ' + (matter.description || 'Описание дела пока не заполнено.') +
                        ' Выполнено задач: ' + completed.length + ' из ' + tasks.length + '.',
                    taskIds: tasks.map(task => task.id)
                };
                if (kind === 'report') return {
                    text: completed.map(task => 'Выполнено: ' + task.title).join('\n') || 'Выполненных задач пока нет.',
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
        })
    };
}

async function scanDeadlines(db, adapters) {
    await db.query(`INSERT INTO notification(staff_id,task_id,kind,revision)
        SELECT CASE WHEN due_on < CURRENT_DATE THEN m.lead_id ELSE t.owner_id END,t.id,
            CASE WHEN due_on < CURRENT_DATE THEN 'overdue' ELSE 'due' END,t.schedule_revision
        FROM task t JOIN matter m ON m.id=t.matter_id
        WHERE t.status <> 'done' AND t.due_on <= CURRENT_DATE + 1
        ON CONFLICT DO NOTHING`);
    for (const channel of ['email', 'push']) {
        if (!adapters[channel]) continue;
        const { rows } = await db.query(`SELECT n.id FROM notification n
            WHERE NOT EXISTS (SELECT 1 FROM integration_delivery d WHERE d.notification_id=n.id AND d.channel=$1)
            ORDER BY n.id LIMIT 100`, [channel]);
        for (const notification of rows) await adapters[channel](notification.id);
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

module.exports = { localAdapters, scanDeadlines, syncConnectedCalendars };
