const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const messageActionDialog = document.createElement('dialog');
messageActionDialog.id='message-action-dialog';
messageActionDialog.className='message-action-dialog';
document.body.append(messageActionDialog);
const notice = document.querySelector('#notice');
const labels = { tasks:'Задачи', calendar:'Календарь', clients:'Клиенты', documents:'Документы',
    chats:'Чаты', notifications:'Уведомления', settings:'Настройки' };
const roles = { admin:'Администратор', lawyer:'Юрист', assistant:'Помощник' };
const lanes = { todo:'К выполнению', doing:'В работе', done:'Готово' };
const iconPaths = {
    tasks: '<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M9 5V3h6v2m-7 8 3 3 5-6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    clients: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m0-14a3 3 0 0 1 0 6m2 2a5 5 0 0 1 4 5"/>',
    documents: '<path d="M3 8V5a1 1 0 0 1 1-1h5l3 3h7a2 2 0 0 1 2 2v1M3 8h7l2 2h9l-2 10H4z"/>',
    chats: '<path d="M20 15a4 4 0 0 1-4 4H9l-5 3 1-5a4 4 0 0 1-2-4V8a4 4 0 0 1 4-4h9a4 4 0 0 1 4 4z"/><path d="M7 11h.1m3.9 0h.1m3.9 0h.1"/>',
    notifications: '<path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20h4"/>',
    settings: '<path d="M4 6h7m5 0h4M4 12h2m5 0h9M4 18h10m5 0h1"/><circle cx="13.5" cy="6" r="2.5"/><circle cx="8.5" cy="12" r="2.5"/><circle cx="16.5" cy="18" r="2.5"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>'
};
const icon = name => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+iconPaths[name]+'</svg>';
const narrowNavigation = window.matchMedia('(max-width: 650px)');
let railCompact = true;
let railWidth = 216;
let chatListWidth = 300;
try {
    railCompact = narrowNavigation.matches || localStorage.getItem('lawan.nav.expanded') !== 'yes';
    const savedRailWidth = Number(localStorage.getItem('lawan.nav.width'));
    const savedChatListWidth = Number(localStorage.getItem('lawan.chat-list.width'));
    if (Number.isFinite(savedRailWidth) && savedRailWidth) railWidth = Math.max(176, Math.min(360, savedRailWidth));
    if (Number.isFinite(savedChatListWidth) && savedChatListWidth) chatListWidth = Math.max(220, Math.min(480, savedChatListWidth));
} catch {}
function setRailCompact(compact) {
    railCompact = compact;
    const layout = app.querySelector('.layout');
    if (!layout) return;
    layout.classList.toggle('compact', compact);
    const toggle = layout.querySelector('[data-action="toggle-nav"]');
    toggle.setAttribute('aria-expanded', String(!compact));
    toggle.setAttribute('aria-label', compact ? 'Развернуть меню' : 'Свернуть меню');
    toggle.title = toggle.getAttribute('aria-label');
    if (!narrowNavigation.matches) {
        try { localStorage.setItem('lawan.nav.expanded', compact ? 'no' : 'yes'); } catch {}
    }
}
const state = { user:null, tasks:[], clients:[], matters:[], taskMatters:[], staff:[], notifications:[], view:'board',
    period:'month', day:new Date(), clientId:null, matterId:null, chatId:null, chatKind:'all', taskTab:'all',
    aiWidgetOpen:false, aiConversationId:null, aiWidgetRows:[], chatUnreadCount:0, replyQuote:'', replyName:'',
    currentChatKind:null, editingMessage:null, contextMenuPosition:null };
let darkMode = false;
try { darkMode = localStorage.getItem('lawan.theme') === 'dark'; } catch {}
document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
function toggleTheme() {
    darkMode = !darkMode;
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    try { localStorage.setItem('lawan.theme', darkMode ? 'dark' : 'light'); } catch {}
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
// Рендерим только ограниченный безопасный Markdown после HTML-экранирования.
const formatMessage = value => esc(value).replace(/\*\*(.+?)\*\*/gs,'<strong>$1</strong>');
const iso = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const dateLabel = value => value ? new Date(String(value).length===10 ? value+'T12:00:00' : value).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}) : '';
const localTime = value => new Date(value).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
const initials = value => value.split(' ').slice(0,2).map(part=>part[0]).join('');
const manage = matter => state.user.role==='admin';
const mayOpen = () => state.user.role==='admin';
const mayCreateMatter = () => ['admin','lawyer'].includes(state.user.role);
const nav = () => location.hash.slice(1).split('/')[0] || 'tasks';
const options = (rows, label, selected) => rows.map(row=>'<option value="'+row.id+'" '+(Number(selected)===row.id?'selected':'')+'>'+esc(label(row))+'</option>').join('');
const btn = (text, action, primary=false, id='') => '<button type="button" class="'+(primary?'primary':'secondary')+'" data-action="'+action+'" data-id="'+id+'">'+text+'</button>';
function segment(label, action, selected, id = '') {
    return '<button type="button" class="secondary" data-action="'+action+'" data-id="'+id+
        '" aria-pressed="'+selected+'">'+label+'</button>';
}

const empty = text => '<div class="empty">'+esc(text)+'</div>';

async function api(path, method='GET', body) {
    const response = await fetch('/api/v1'+path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},
        body:body===undefined?undefined:JSON.stringify(body)});
    if(response.status===204) return;
    const data=await response.json().catch(()=>({}));
    if(!response.ok) {
        const error=new Error(data.error||({401:'Войдите в рабочее пространство.',403:'Действие недоступно.'}[response.status])||'Не удалось выполнить запрос.');
        error.status=response.status;
        throw error;
    }
    return data;
}
async function refresh() {
    const [tasks,clients,matters,staff,notifications,conversations,adminTaskMatters]=await Promise.all([...['/tasks','/clients','/matters','/staff','/notifications','/conversations'].map(path=>api(path)),state.user.role==='admin'?api('/matters?tasks=1'):Promise.resolve(null)]);
    Object.assign(state,{tasks,clients,matters,taskMatters:adminTaskMatters||matters,staff,notifications,chatUnreadCount:conversations.reduce((sum,row)=>sum+Number(row.unread||0),0)});
}
function showError(error) {
    notice.textContent=error.message;
    clearTimeout(showError.timer);
    showError.timer=setTimeout(()=>notice.textContent='',5500);
}
function form(title, fields, submit, button='Сохранить') {
    dialog.innerHTML='<form><div class="dialog-head"><h2>'+esc(title)+'</h2><button class="icon" type="button" data-action="close" aria-label="Закрыть">×</button></div>'+
        fields+'<div class="form-actions"><button class="primary">'+button+'</button></div></form>';
    if(!dialog.open) dialog.showModal();
    dialog.querySelector('form').onsubmit=async event=>{
        event.preventDefault();
        const button=event.target.querySelector('.form-actions button');
        button.disabled=true;
        try { await submit(Object.fromEntries(new FormData(event.target)),event.target); }
        catch(error) {showError(error);}
        finally {button.disabled=false;}
    };
}
const input = (label,name,type='text',value='',required=true) => type==='password' ? '<label class="password-field">'+label+'<span class="password-input-wrap"><input name="'+name+'" type="password" value="'+esc(value)+'" '+(required?'required':'')+'><button class="password-toggle" type="button" aria-label="Показать пароль" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg></button></span></label>' : '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+'></label>';
const select = (label,name,items) => '<label>'+label+'<select name="'+name+'" required>'+items+'</select></label>';
const textarea = (label,name) => '<label>'+label+'<textarea name="'+name+'" rows="3"></textarea></label>';
function detailHeading(title, description, action) {
    return '<header class="page-head"><div><h2>'+title+'</h2><p>'+description+'</p></div>'+action+'</header>';
}
let avatarRevision=Date.now();
function profileAvatar() {
    return '<span class="avatar self-profile-avatar">' +
        (state.user.has_avatar
            ? '<img alt="" src="/api/v1/me/avatar?v=' + avatarRevision + '">'
            : esc(initials(state.user.name))) +
        '</span>';
}

async function profileImage(file) {
    if (
        file.size > 5 * 1024 * 1024 ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
    ) {
        throw new Error('Выберите PNG, JPEG или WebP до 5 МБ.');
    }

    const image = await createImageBitmap(file);

    try {
        const canvas = document.createElement('canvas');

        canvas.width = 256;
        canvas.height = 256;

        const side = Math.min(image.width, image.height);

        canvas.getContext('2d').drawImage(
            image,
            (image.width - side) / 2,
            (image.height - side) / 2,
            side,
            side,
            0,
            0,
            256,
            256
        );

        return canvas.toDataURL('image/png').split(',')[1];

    } finally {
        image.close();
    }
}

function openProfile() {
    form(
        'Мой профиль',

        '<div class="profile-preview">' +
            profileAvatar() +
        '</div>' +

        input(
            'Имя и фамилия',
            'name',
            'text',
            state.user.name
        ) +

        input(
            'Электронная почта',
            'email',
            'email',
            state.user.email
        ) +

        '<label>Фото профиля' +
            '<input type="file" name="avatarFile" ' +
            'accept="image/png,image/jpeg,image/webp">' +
        '</label>' +

        '<label class="profile-remove">' +
            '<input type="checkbox" name="removeAvatar">' +
            ' Удалить фото' +
        '</label>' +

        '<hr>' +

        '<p class="muted">' +
            'Для смены почты или пароля введите текущий пароль.' +
        '</p>' +

        '<label>Текущий пароль' +
            '<input name="currentPassword" ' +
            'type="password" autocomplete="current-password">' +
        '</label>' +

        '<label>Новый пароль (от 12 символов)' +
            '<input name="newPassword" ' +
            'type="password" autocomplete="new-password">' +
        '</label>' +

        '<label>Повторите новый пароль' +
            '<input name="confirmPassword" ' +
            'type="password" autocomplete="new-password">' +
        '</label>',

        async (values, node) => {
            if (values.newPassword !== values.confirmPassword) {
                throw new Error('Новые пароли не совпадают.');
            }

            const body = {
                name: values.name,
                email: values.email,
                currentPassword: values.currentPassword,
                newPassword: values.newPassword
            };

            const file = node.elements.avatarFile.files[0];

            if (file && node.elements.removeAvatar.checked) {
                throw new Error(
                    'Выберите загрузку или удаление фото.'
                );
            }

            if (file) {
                body.avatar = await profileImage(file);
            } else if (node.elements.removeAvatar.checked) {
                body.avatar = null;
            }

            await api('/me', 'PATCH', body);
            avatarRevision=Date.now();

            state.user = await api('/me');

            await done();

            showError(new Error('Профиль сохранён.'));
        }
    );
}

function shell(content) {
    const page = nav();

    const count = state.notifications.filter(
        row => !row.read_at
    ).length;

    const actions = {
        tasks: btn('+ Новая задача', 'new-task', true),
        calendar: btn('+ Событие', 'new-event', true),
        documents: btn('+ Загрузить', 'upload', true),
        chats: btn('+ Новый чат', 'new-chat', true),

        clients:
            mayOpen() &&
            !state.clients.some(c => c.id === state.clientId) &&
            !state.matterId
                ? btn('+ Клиент', 'new-client', true)
                : ''
    };

    const toggleLabel = railCompact
        ? 'Развернуть меню'
        : 'Свернуть меню';

    const link = name =>
        '<a class="' +
        (page === name ? 'selected' : '') +
        '" href="#' + name +
        '" title="' + labels[name] +
        '" aria-label="' + labels[name] +

        (name === 'notifications' && count
            ? ', непрочитанных: ' + count
            : '') +

        (name === 'chats' && state.chatUnreadCount ? ', непрочитанных сообщений: ' + state.chatUnreadCount : '') +
        '"' +

        (page === name ? ' aria-current="page"' : '') +

        '>' +

        icon(name) +

        '<span class="nav-text">' +
            labels[name] +
        '</span>' +

        (name === 'notifications' && count
            ? '<span class="nav-count">' + count + '</span>'
            : '') +
        (name === 'chats' && state.chatUnreadCount ? '<span class="nav-count">'+state.chatUnreadCount+'</span>' : '') +

        '</a>';

    app.innerHTML =
        '<div class="layout ' +

        (railCompact ? 'compact ' : '') +

        (page === 'chats' ? 'chat-workspace' : '') +

        '" style="--rail-expanded-width:'+railWidth+'px"><aside class="sidebar">' +

        '<a class="brand" href="#tasks" ' +
        'aria-label="Lawan" title="Lawan">' +

        '<img class="logo" src="/lawan-mark.svg" ' +
        'alt="" width="40" height="40">' +

        '<span class="nav-text">Lawan</span></a>' +

        '<button class="nav-toggle" type="button" ' +
        'data-action="toggle-nav" ' +
        'aria-controls="app-navigation" ' +
        'aria-expanded="' + (!railCompact) + '" ' +
        'aria-label="' + toggleLabel + '" ' +
        'title="' + toggleLabel + '">' +

        icon('menu') +

        '</button>' +

        '<nav id="app-navigation" ' +
        'aria-label="Основная навигация">' +

        Object.keys(labels).map(link).join('') +

        '</nav>' +

        '<div class="profile">' +

        '<button type="button" class="profile-open" ' +
        'data-action="profile" title="Мой профиль" ' +
        'aria-label="Мой профиль">' +

        profileAvatar() +

        '<span class="profile-text">' +

        '<strong>' + esc(state.user.name) + '</strong>' +

        '<small>' + roles[state.user.role] + '</small>' +

        '</span></button>' +

        '<button type="button" aria-label="Выйти" ' +
        'title="Выйти" class="icon" ' +
        'data-action="logout"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10"/><path d="M13 8l5 4-5 4"/><path d="M18 12H9"/></svg></button>' +

        '</div><div class="resize-handle sidebar-resize" data-resize="sidebar" role="separator" aria-orientation="vertical" aria-label="Изменить ширину бокового меню" tabindex="0" aria-valuemin="176" aria-valuemax="360" aria-valuenow="'+railWidth+'"></div></aside>' +

        '<div class="stage">' +

        '<header class="top">' +

        '<h1>' + labels[page] + '</h1>' +

        '<div class="segments">' +

        (actions[page] || '') +

        '<a class="bell" href="#notifications" ' +
        'aria-label="Уведомления' +

        (count ? ', непрочитанных: ' + count : '') +

        '">' +

        icon('notifications') +

        (count ? '<span>' + count + '</span>' : '') +

        '</a></div></header>' +

        '<main>' + content + '</main>' +

        '</div></div>';
}
function login(register=false) {
    document.querySelector('.ai-widget')?.remove();
    app.innerHTML='<main class="login"><form><div class="brand"><img class="logo" src="/lawan-mark.svg" alt="" width="40" height="40">Lawan</div><h1>Рабочее пространство</h1><p>Войдите, чтобы открыть дела и задачи команды.</p>'+
        (register?input('Имя','name'):'')+input('Почта','email','email')+input('Пароль','password','password')+(register?select('Роль','role','<option value="lawyer">Юрист</option><option value="assistant">Помощник</option>'):'')+'<p class="registration-status" role="status"></p><button class="primary" type="submit">'+(register?'Отправить заявку':'Войти')+'</button><button type="button" class="registration-switch">'+(register?'Вернуться ко входу':'Зарегистрироваться')+'</button></form></main>';
    app.querySelector('.registration-switch').onclick=()=>login(!register);
    const loginForm = app.querySelector('form');
    const submit = loginForm.querySelector('button[type="submit"]');
    loginForm.elements.email.autocomplete = 'username';
    loginForm.elements.password.autocomplete = register?'new-password':'current-password';
    const passwordToggle = loginForm.querySelector('.password-toggle');
    passwordToggle?.addEventListener('click', () => {
        const visible = loginForm.elements.password.type === 'password';
        loginForm.elements.password.type = visible ? 'text' : 'password';
        passwordToggle.innerHTML = visible
            ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.1 3.8M6.2 6.2C3.5 8.1 2 12 2 12s3.6 7 10 7a10.8 10.8 0 0 0 4.1-.8"/></svg>'
            : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
        passwordToggle.setAttribute('aria-label', visible ? 'Скрыть пароль' : 'Показать пароль');
        passwordToggle.setAttribute('aria-pressed', String(visible));
    });
    loginForm.elements.email.focus();

    loginForm.onkeydown = event => {
        if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
        event.preventDefault();
        if (!event.repeat && !submit.disabled) loginForm.requestSubmit(submit);
    };
    loginForm.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        try {
            const values=Object.fromEntries(new FormData(loginForm));
            if(register) {
                const result=await api('/registration','POST',values);
                login();
                app.querySelector('.registration-status').textContent=result.message;
                return;
            }
            await api('/sessions','POST',values);
            state.user = await api('/me');
            await refresh();
            await render();
        } catch (error) {
            loginForm.querySelector('.registration-status').textContent=error.message;
        } finally {
            submit.disabled = false;
        }
    };
}
function isTaskOverdue(task) {
    return Boolean(task.due_on && task.status!=='done' && Date.parse(task.due_on+'T'+(task.due_time||'23:59:59').slice(0,8)+'+03:00') < Date.now());
}
function taskCard(task) {
    const overdue=isTaskOverdue(task);
    return '<article class="task-card" draggable="'+(manage(task)||task.owner_id===state.user.id)+'" data-task="'+task.id+'">'+
        '<div class="card-meta"><span>'+esc(task.client_name)+'</span>'+(task.priority==='high'?'<span class="priority">Высокий</span>':'')+'</div>'+
        '<button class="task-title" data-action="task" data-id="'+task.id+'">'+esc(task.title)+'</button><p>'+esc(task.matter_title)+'</p>'+
        '<footer><span class="'+(overdue?'overdue':'')+'">'+(task.due_on?'▦ '+dateLabel(task.due_on)+(task.due_time?' · '+task.due_time.slice(0,5):''):'Без срока')+'</span>'+
        '<span class="avatar mini" title="'+esc(task.owner_name)+'">'+esc(initials(task.owner_name))+'</span></footer></article>';
}
function taskPage() {
    const mine=state.tasks.filter(t=>t.owner_id===state.user.id);
    const all=(state.taskTab==='mine'?mine:state.tasks).filter(t=>!state.boardMatterId||t.matter_id===state.boardMatterId);
    const overdue=all.filter(t=>isTaskOverdue(t)).length;
    const stats=Object.entries({'Открытые задачи':all.filter(t=>t.status!=='done').length,'В работе':all.filter(t=>t.status==='doing').length,
        'Просрочено':overdue,'Завершено':all.filter(t=>t.status==='done').length});
    return '<div class="stats">'+stats.map(([name,count],i)=>'<div><span>'+name+'</span><strong class="'+(i===2&&count?'overdue':'')+'">'+count+'</strong></div>').join('')+'</div>'+
        '<div class="toolbar"><div class="segments"><div class="switcher" role="group" aria-label="Фильтр задач">'+segment('Все задачи','all',state.taskTab==='all')+segment('Мои задачи','mine',state.taskTab==='mine')+'</div><select id="board-filter" aria-label="Доска по делу"><option value="0">Все дела</option>'+options(state.taskMatters,m=>m.title,state.boardMatterId)+'</select></div><div class="switcher" role="group" aria-label="Вид задач">'+
        segment('Доска','board',state.view==='board')+segment('Гант','gantt',state.view==='gantt')+'<a class="secondary" href="#calendar'+(state.boardMatterId?'/'+state.boardMatterId:'')+'">Календарь</a></div></div>'+
        (state.view==='gantt'?gantt(all):'<div class="board">'+Object.entries(lanes).map(([id,title])=>{
            const tasks=all.filter(t=>t.status===id);
            return '<section class="lane" data-status="'+id+'"><h2><i></i>'+title+'<span>'+tasks.length+'</span></h2>'+
                (tasks.length?tasks.map(taskCard).join(''):empty('Нет задач'))+'</section>';
        }).join('')+'</div>');
}
function gantt(tasks) {
    const scheduled=tasks.filter(t=>t.due_on);
    if(!scheduled.length) return empty('У задач пока нет сроков.');
    const ranges=scheduled.map(t=>[Date.parse(t.starts_on||t.due_on),Date.parse(t.due_on)+86400000]);
    const low=Math.min(...ranges.map(r=>r[0]));
    const high=Math.max(...ranges.map(r=>r[1]));
    return '<section class="table"><div class="gantt-head"><strong>График задач</strong><span>'+dateLabel(new Date(low).toISOString().slice(0,10))+' — '+dateLabel(new Date(high-86400000).toISOString().slice(0,10))+'</span></div>'+
        scheduled.map((t,i)=>'<div class="gantt-row"><button class="task-title" data-action="task" data-id="'+t.id+'">'+esc(t.title)+'</button><div class="track"><span style="left:'+((ranges[i][0]-low)/(high-low)*100)+'%;width:'+((ranges[i][1]-ranges[i][0])/(high-low)*100)+'%"></span></div></div>').join('')+'</section>';
}
const weekNames = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
const moscowClock = new Intl.DateTimeFormat('sv-SE',{
    timeZone:'Europe/Moscow', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23'
});
const moscowStamp = value => moscowClock.format(new Date(value)).replace(' ', 'T');
const calendarDate = key => new Date(key+'T12:00:00');
const calendarMatter = () => Number(location.hash.split('/')[1]) || null;

function monthDays(year,month) {
    const offset=(new Date(year,month,1).getDay()+6)%7;
    const length=new Date(year,month+1,0).getDate();
    return Array.from({length:Math.ceil((offset+length)/7)*7},(_,i)=>new Date(year,month,i-offset+1,12));
}

function calendarItems() {
    const filter=calendarMatter();
    const tasks=state.tasks.filter(t=>t.due_on && (!filter || t.matter_id===filter)).map(t=>({
        kind:'task', id:t.id, title:t.title, matter:t.matter_title, color:t.calendar_color,
        start:t.due_on+'T'+(t.due_time?.slice(0,5)||''), endDay:t.due_on
    }));
    const matters=new Map(state.matters.map(m=>[m.id,m.title]));
    const events=state.events.filter(e=>!filter || e.matter_id===filter).map(e=>({
        kind:'event', id:e.id, title:e.title, matter:matters.get(e.matter_id)||'',
        start:moscowStamp(e.starts_at), end:moscowStamp(e.ends_at),
        endDay:moscowStamp(new Date(e.ends_at).getTime()-1).slice(0,10)
    }));
    return tasks.concat(events).sort((a,b)=>a.start.localeCompare(b.start)||a.title.localeCompare(b.title));
}
function itemsOn(items,key) {
    return items.filter(i=>i.start.slice(0,10)<=key && key<=i.endDay);
}
function itemTime(item,key) {
    if(item.kind==='task') return item.start.slice(11);
    const from=item.start.slice(0,10)<key?'00:00':item.start.slice(11);
    const to=item.end.slice(0,10)>key?'24:00':item.end.slice(11);
    return from+'–'+to;
}
const defaultCalendarFill='#eee2d0';

function fillPicker(value) {
    return '<div class="fill-picker"><label>Заливка задачи в календаре<input type="color" data-task-fill value="'+esc(value||defaultCalendarFill)+'"></label>'+
        '<input type="hidden" name="calendarColor" value="'+esc(value||'')+'">'+btn('По умолчанию','reset-fill')+'</div>';
}

function calendarPaint(item) {
    if(item.kind!=='task' || !/^#[0-9a-f]{6}$/i.test(item.color||'')) return '';
    const channels=item.color.slice(1).match(/../g).map(pair=>parseInt(pair,16));
    if(document.documentElement.dataset.theme==='dark') {
        const mixed=channels.map((value,index)=>Math.round(value*.35+[27,34,44][index]*.65));
        return 'background-color:rgb('+mixed.join(',')+');color:#edf2f8;';
    }
    const rgb=channels.map(value=>value/255)
        .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    const luminance=0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2];
    return 'background-color:'+item.color+';color:'+(luminance>0.179?'#000000':'#ffffff')+';';
}

function itemButton(item,key) {
    const paint=calendarPaint(item);
    return '<button type="button" class="secondary" data-action="'+item.kind+'" data-id="'+item.id+'"'+
        (paint?' style="'+paint+'"':'')+'>'+esc([itemTime(item,key),item.title].filter(Boolean).join(' · '))+'</button>';
}
function yearCalendar(date,items) {
    const daysWithWork=new Set(items.map(item=>item.start.slice(0,10)));
    return '<div class="year-grid">'+Array.from({length:12},(_,month)=>{
        const start=new Date(date.getFullYear(),month,1,12);
        const days=monthDays(date.getFullYear(),month).map(d=>{
            if(d.getMonth()!==month) return '<span></span>';
            return '<span class="'+(daysWithWork.has(iso(d))?'marked':'')+'">'+d.getDate()+'</span>';
        }).join('');
        return '<button class="mini-month" data-action="open-month" data-id="'+iso(start)+'"><strong>'+
            start.toLocaleDateString('ru-RU',{month:'long'})+'</strong><span class="mini-grid" aria-hidden="true">'+
            weekNames.map(n=>'<small>'+n+'</small>').join('')+days+'</span></button>';
    }).join('')+'</div>';
}
function daySchedule(date,items) {
    const key=iso(date);
    const rows=itemsOn(items,key);
    const untimed=rows.filter(i=>!itemTime(i,key));
    const minutes=text=>Number(text.slice(0,2))*60+Number(text.slice(3,5));
    const timed=rows.filter(i=>itemTime(i,key)).map(item=>{
        const label=itemTime(item,key);
        const start=Math.min(minutes(label),1415);
        const end=item.kind==='event'?minutes(label.slice(6)):start;
        return {item,start,end:Math.min(1440,Math.max(start+25,end))};
    }).sort((a,b)=>a.start-b.start||b.end-a.end);
    // Simultaneous appointments share columns within each overlapping group.
    let group=[], columnEnds=[];
    const blocks=[];
    function finishGroup() {
        for(const entry of group) {
            const width=100/columnEnds.length;
            const label=itemTime(entry.item,key)+' · '+entry.item.title;
            blocks.push('<button class="schedule-entry" data-action="'+entry.item.kind+'" data-id="'+entry.item.id+
                '" title="'+esc(label)+'" style="'+calendarPaint(entry.item)+'top:'+entry.start/14.4+'%;height:'+(entry.end-entry.start)/14.4+
                '%;left:'+entry.column*width+'%;width:'+width+'%">'+esc(label)+'</button>');
        }
        group=[];columnEnds=[];
    }
    for(const entry of timed) {
        if(columnEnds.length && entry.start>=Math.max(...columnEnds)) finishGroup();
        let col=columnEnds.findIndex(end=>end<=entry.start);
        if(col<0) col=columnEnds.length;
        entry.column=col;
        columnEnds[col]=entry.end;
        group.push(entry);
    }
    finishGroup();
    const slots=Array.from({length:24},(_,h)=>{
        const hour=String(h).padStart(2,'0')+':00';
        return '<button class="event-slot" data-action="slot-event" data-id="'+hour+'" aria-label="Новое событие в '+hour+'"></button>';
    }).join('');
    const hours=Array.from({length:24},(_,h)=>{
        const hour=String(h).padStart(2,'0')+':00';
        return '<button class="hour-slot" data-action="slot-task" data-id="'+hour+'" aria-label="Создать задачу на '+hour+'">'+hour+'</button>';
    }).join('');
    return '<div class="day-schedule"><div class="untimed"><strong>Без времени</strong>'+
        (untimed.map(i=>itemButton(i,key)).join('')||'<span>—</span>')+'</div>'+
        '<div class="schedule-scroll" data-first-hour="'+Math.min(8,Math.floor((timed[0]?.start??480)/60))+
        '"><div class="schedule-grid"><div class="hour-labels">'+hours+'</div><div class="time-track">'+slots+blocks.join('')+'</div></div></div></div>';
}
function searchCalendar(query) {
    const q=query.trim().toLocaleLowerCase('ru');
    if(!q) return '';
    const hits=state.calendarItems.filter(i=>(i.title+' '+i.matter).toLocaleLowerCase('ru').includes(q));
    return hits.length?hits.map(i=>{
        const date=i.start.slice(0,10);
        return '<div class="calendar-hit">'+itemButton(i,date)+btn(esc(calendarDate(date).toLocaleDateString('ru-RU')),'open-day',false,date)+'</div>';
    }).join(''):empty('Совпадений нет.');
}
const planner = { preview:false, tasks:true, events:true, query:'', filtersOpen:!window.matchMedia('(max-width: 1100px)').matches };

function plannerSidebar(d) {
    const chosen=iso(d);
    const cells=monthDays(d.getFullYear(),d.getMonth()).map(date=>{
        const key=iso(date);
        return '<button data-action="pick-date" data-id="'+key+'" aria-label="'+key+'" aria-pressed="'+(key===chosen)+
            '" class="'+(date.getMonth()!==d.getMonth()?'adjacent':'')+'">'+date.getDate()+'</button>';
    }).join('');
    return '<details class="planner-side" '+(planner.filtersOpen?'open':'')+'><summary>Даты и фильтры</summary><div class="mini-heading">'+
        btn('‹','mini-prev')+'<strong>'+d.toLocaleDateString('ru-RU',{year:'numeric',month:'long'})+'</strong>'+btn('›','mini-next')+
        '</div><div class="mini-picker">'+weekNames.map(n=>'<small>'+n+'</small>').join('')+cells+'</div>'+
        '<fieldset><legend>Показывать</legend><label><input type="checkbox" data-cal-kind="tasks" '+(planner.tasks?'checked':'')+'>Сроки задач</label>'+
        '<label><input type="checkbox" data-cal-kind="events" '+(planner.events?'checked':'')+'>События</label></fieldset></details>';
}
function plannerAgenda(d,items) {
    const dates=monthDays(d.getFullYear(),d.getMonth()).filter(date=>date.getMonth()===d.getMonth());
    return dates.map(date=>{
        const key=iso(date), entries=itemsOn(items,key);
        return entries.length?'<section class="agenda-date">'+btn(esc(date.toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'long'})),'open-day',false,key)+
            '<div>'+entries.map(item=>itemButton(item,key)).join('')+'</div></section>':'';
    }).join('')||empty('В этом месяце записей нет.');
}
async function calendarPage() {
    state.events=await api('/events');
    const items=state.calendarItems=calendarItems().filter(i=>i.kind==='task'?planner.tasks:planner.events);
    const d=state.day, period=state.period;
    const heading=period==='year'?String(d.getFullYear()):d.toLocaleDateString('ru-RU',
        period==='day'?{weekday:'long',day:'numeric',month:'long',year:'numeric'}:{month:'long',year:'numeric'});
    const modes=Object.entries({day:'День',week:'Неделя',month:'Месяц',year:'Год',agenda:'Расписание'}).map(([id,label])=>
        '<button class="secondary" data-action="period" data-id="'+id+'" aria-pressed="'+(period===id)+'">'+label+'</button>').join('');
    const filter=state.taskMatters.find(m=>m.id===calendarMatter());
    const toolbar=(filter?'<p>'+esc(filter.title)+'</p>':'')+'<div class="toolbar"><div class="segments">'+btn('‹','previous')+
        btn('Сегодня','today')+btn('›','next')+'<strong>'+heading+'</strong></div><div class="switcher" role="group" aria-label="Вид календаря">'+modes+'</div></div>'+
        '<div class="calendar-tools"><input type="search" id="calendar-search" aria-label="Поиск по календарю" placeholder="Поиск по названию или делу" value="'+esc(planner.query)+'"><span>Время московское</span>'+
        (period==='day'?btn('+ Задача','new-task',true):'')+'</div><div id="calendar-hits" aria-live="polite">'+searchCalendar(planner.query)+'</div>';
    const preview=planner.preview && (period==='month'||period==='week');
    const wrap=body=>'<div class="planner">'+plannerSidebar(d)+'<div class="planner-main">'+toolbar+
        '<div class="planner-body '+(preview?'with-preview':'')+'"><div class="planner-content">'+body+'</div>'+
        (preview?'<aside class="planner-preview" aria-label="Выбранный день"><header><h2>'+esc(d.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'}))+
        '</h2><button class="icon" data-action="close-preview" aria-label="Закрыть расписание дня">×</button></header>'+
        '<div class="segments">'+btn('Развернуть день','open-day',false,iso(d))+btn('+ Задача','new-task')+'</div>'+daySchedule(d,items)+'</aside>':'')+'</div></div></div>';
    if(period==='year') return wrap(yearCalendar(d,items));
    if(period==='day') return wrap(daySchedule(d,items));
    if(period==='agenda') return wrap(plannerAgenda(d,items));
    const dates=period==='month'?monthDays(d.getFullYear(),d.getMonth()):Array.from({length:7},(_,i)=>
        new Date(d.getFullYear(),d.getMonth(),d.getDate()-(d.getDay()+6)%7+i,12));
    const today=moscowStamp(Date.now()).slice(0,10);
    return wrap('<div class="calendar '+period+'">'+weekNames.map(n=>'<div class="weekday">'+n+'</div>').join('')+
        dates.map(day=>{
            const key=iso(day);
            return '<div data-calendar-date="'+key+'" class="day '+(key===iso(d)&&preview?'picked ':'')+([0,6].includes(day.getDay())?'weekend ':'')+(day.getMonth()!==d.getMonth()?'outside ':'')+(key===today?'today':'')+'">'+
                '<button class="date-open" aria-label="Открыть '+key+'" data-action="pick-date" data-id="'+key+'">'+day.getDate()+'</button>'+
                itemsOn(items,key).map(i=>itemButton(i,key)).join('')+'</div>';
        }).join('')+'</div>');
}
function clientsPage() {
    const client=state.clients.find(c=>c.id===state.clientId);
    if(!client) {
        return '<div class="table"><div class="filter"><input id="client-search" placeholder="Поиск по имени или группе" aria-label="Поиск клиентов"></div>'+
            (state.clients.length?state.clients.map(c=>'<div class="row client-row" data-search="'+esc((c.name+' '+c.category).toLowerCase())+'">'+
            '<div><button class="task-title" data-action="client" data-id="'+c.id+'">'+esc(c.name)+'</button><small>'+esc(c.contact)+'</small></div><span>'+esc(c.category||'Без группы')+'</span></div>').join(''):empty('Клиентов пока нет.'))+'</div>';
    }
    return btn('Все клиенты','clients')+detailHeading(esc(client.name),esc([client.category,client.contact].filter(Boolean).join(' · ')),
        mayCreateMatter()?btn('+ Дело','new-matter',true):'')+
        '<div class="table"><div class="filter"><strong>Дела клиента</strong></div>'+state.matters.filter(m=>m.client_id===client.id).map(m=>'<div class="row"><button class="task-title" data-action="matter" data-id="'+m.id+'">'+esc(m.title)+'</button><span>'+esc(m.responsible_names||m.lead_name)+'</span></div>').join('')+'</div>';
}
async function matterPage() {
    const m=state.matters.find(row=>row.id===state.matterId);
    if(!m) return clientsPage();
    const [artifacts,team,documents]=await Promise.all([api('/matters/'+m.id+'/ai'),api('/matters/'+m.id+'/team'),api('/documents')]);
    return btn('К клиенту','client',false,m.client_id)+detailHeading(esc(m.title),esc(m.client_name+' · Ведёт: '+(m.responsible_names||m.lead_name)),
        manage(m)?btn('+ Участник','team',false,m.id):'')+
        (m.description?'<p>'+esc(m.description)+'</p>':'')+'<div class="detail-grid"><section class="table panel"><h2>Задачи</h2>'+
        (state.tasks.filter(t=>t.matter_id===m.id).map(taskCard).join('')||empty('Нет задач.'))+
        '<h2>Документы</h2>'+documents.filter(d=>d.matter_id===m.id).map(d=>'<p><a href="/api/v1/documents/'+d.id+'/content">'+esc(d.name)+'</a></p>').join('')+
        '<h2>Команда</h2>'+team.map(s=>'<p>'+esc(s.name)+' <small>'+roles[s.role]+'</small></p>').join('')+
        '</section><section class="table panel"><h2>ИИ по делу</h2>'+
        (state.user.role!=='assistant'&&state.user.integrations.ai!=='off'?'<div class="segments">'+btn('Справка','ai-brief')+btn('Что сделано','ai-report')+btn('Предложить задачу','ai-tasks')+'</div>':'')+
        (artifacts.map(a=>'<article class="artifact"><strong>'+esc(({brief:'Справка',report:'Отчёт по работе',tasks:a.output.title})[a.kind])+'</strong><p>'+esc(a.output.text)+'</p>'+
        a.output.taskIds.map(id=>btn('Задача '+id,'task',false,id)).join(' ')+
        (a.kind==='tasks'?(a.applied_task_id?btn('Открыть созданную задачу','task',false,a.applied_task_id):manage(m)?btn('Назначить','apply-ai',true,a.id):''):'')+'</article>').join('')||empty('Результатов пока нет.'))+'</section></div>';
}
async function documentsPage() {
    const [docs,folders]=await Promise.all([api('/documents'),api('/folders')]);
    state.folders=folders;
    state.documents=docs;
    const folder=Number(state.folderId||0);
    const current=folders.find(row=>row.id===folder);
    const canMirror=current && state.user.integrations.drive==='live' && manage(state.matters.find(m=>m.id===current.matter_id));
    return '<div class="toolbar"><div class="switcher" role="group" aria-label="Папки файлов">'+segment('Все файлы','folder-filter',folder===0,0)+folders.map(f=>segment(esc(f.name),'folder-filter',folder===f.id,f.id)).join('')+'</div>'+'<div class="segments">'+(canMirror?btn(current.drive_enabled?'Отключить Drive':'Включить Drive','folder-drive',false,current.id):'')+btn('+ Папка','new-folder')+'</div></div>'+
        '<div class="table">'+(docs.filter(d=>!folder||d.folder_id===folder).map(d=>'<div class="row"><div><a href="/api/v1/documents/'+d.id+'/content">'+esc(d.name)+'</a><small>'+esc(d.matter_title)+'</small></div><span>'+Math.ceil(d.size/1024)+' КБ</span>'+btn('Версии и связи','document-detail',false,d.id)+'</div>').join('')||empty('В этой папке пока нет документов.'))+'</div>';
}
async function messages(id) {
    const rows=await api('/conversations/'+id+'/messages');
    if(rows.length) await api('/conversations/'+id+'/read','PUT',{messageId:rows.at(-1).id});
    return rows;
}
function messageList(rows) {
    const byId=new Map(rows.map(row=>[row.id,row]));
    return rows.map(m=>{
        const deleted=Boolean(m.deleted_at);
        const quoted=byId.get(m.reply_to);
        const author=m.name||'ИИ-помощник';
        return '<article class="bubble '+(m.staff_id===state.user.id?'own ':'')+(deleted?'deleted':'')+'" data-message-id="'+m.id+'" data-conversation-id="'+m.conversation_id+'" data-staff-id="'+(m.staff_id??'')+'" data-message-body="'+esc(m.body||'').replace(/\n/g,'&#10;')+'">'+
            '<strong class="message-author">'+esc(author)+'</strong>'+
            (m.reply_to?'<div class="message-reply-preview"><small>Ответ на '+esc(quoted?.name||'сообщение')+'</small><span>'+formatMessage(m.reply_quote||quoted?.body?.slice(0,180)||'Сообщение удалено')+'</span></div>':'')+
            (deleted?'<p class="deleted-copy">Сообщение удалено</p>':(m.body?'<p class="message-body">'+formatMessage(m.body)+'</p>':'')+messageAttachmentsMarkup(m))+
            '<footer class="message-meta">'+(m.edited_at&&!deleted?'<span>изменено</span>':'')+'<time datetime="'+esc(m.sent_at)+'">'+localTime(m.sent_at)+'</time></footer></article>';
    }).join('')||empty('Начните обсуждение.');
}
function replyPreviewMarkup() {
    if(!state.replyTo) return '';
    return '<div class="reply-compose-preview"><span><strong>Ответ '+esc(state.replyName||'на сообщение')+'</strong><small>'+formatMessage(state.replyQuote||'')+'</small></span><button type="button" class="reply-cancel" data-action="cancel-reply" aria-label="Отменить ответ">×</button></div>';
}
function compose(id, inTask, allowAttachments=true) {
    state.chatLastMessage=null;
    const edit=state.editingMessage?.conversationId===Number(id)?state.editingMessage:null;
    return '<form class="compose'+(edit?' editing-message':'')+'" data-conversation="'+id+'" '+(edit?'data-edit-message="'+edit.id+'" ':'')+(inTask?'data-task-compose':'')+'>'+
        (edit?'<div class="edit-compose-preview"><span><strong>Редактирование сообщения</strong><small>'+formatMessage(edit.body)+'</small></span><button type="button" class="reply-cancel" data-action="cancel-message-edit" aria-label="Отменить редактирование">×</button></div>':replyPreviewMarkup())+'<div class="compose-row">'+
        (!edit&&allowAttachments?'<label class="chat-attach" title="Прикрепить фото, документ, аудио или видео" aria-label="Прикрепить файл"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5L14.2 1.4a4 4 0 0 1 5.7 5.7L8.6 18.4a2 2 0 0 1-2.8-2.8l9.9-9.9"/></svg><input name="files" type="file" multiple accept="image/*,audio/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.rtf,.zip" aria-label="Выбрать файлы"></label>':'')+
        '<textarea name="body" rows="1" maxlength="4000" placeholder="Написать сообщение…" aria-label="Текст сообщения">'+(edit?esc(edit.body):'')+'</textarea>'+
        '<button class="send-btn" type="submit" aria-label="'+(edit?'Сохранить изменения':'Отправить сообщение')+'" title="'+(edit?'Сохранить':'Отправить')+'"><svg viewBox="0 0 24 24" aria-hidden="true">'+(edit?'<path d="m5 12 4.5 4.5L19 7"/>':'<path d="M21.5 2.8 14.8 21a1 1 0 0 1-1.9 0l-3.1-7.8-7.8-3.1a1 1 0 0 1 0-1.9l18.2-6.7a1 1 0 0 1 1.3 1.3Z"/><path d="m9.8 13.2 5.1-5.1"/>')+'</svg></button></div>'+(allowAttachments&&!edit?'<small class="attachment-selection" aria-live="polite"></small>':'')+'</form>';
}
function messageAttachmentsMarkup(message) {
    return (message.attachments||[]).map(file=>{
        const url='/api/v1/conversations/'+message.conversation_id+'/attachments/'+file.id+'/content';
        const type=String(file.type||'');
        if(/^image\/(jpeg|png|gif|webp)$/.test(type)) return '<a class="message-file message-image" href="'+url+'" target="_blank" rel="noopener"><img loading="lazy" src="'+url+'" alt="'+esc(file.name)+'"><span>'+esc(file.name)+'</span></a>';
        if(/^audio\/(mpeg|mp4|ogg|wav|webm)$/.test(type)) return '<div class="message-file"><strong>'+esc(file.name)+'</strong><audio controls preload="none" src="'+url+'"></audio></div>';
        if(/^video\/(mp4|webm|quicktime)$/.test(type)) return '<div class="message-file"><video controls preload="metadata" src="'+url+'"></video><strong>'+esc(file.name)+'</strong></div>';
        return '<a class="message-file message-download" href="'+url+'"><span aria-hidden="true">↧</span><span><strong>'+esc(file.name)+'</strong><small>'+Math.max(1,Math.ceil(file.size/1024))+' КБ · скачать</small></span></a>';
    }).join('');
}
function contactAvatar(person,size='') {
    return '<span class="person-avatar '+size+'">'+(person?.has_avatar?'<img loading="lazy" src="/api/v1/staff/'+person.id+'/avatar" alt="">':'')+'<span>'+esc(initials(person?.name||'?'))+'</span></span>';
}
function assistantAvatar(size='') {
    return '<span class="conversation-symbol assistant-avatar '+size+'" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.5 14.8 9.2 21.5 12l-6.7 2.8L12 21.5l-2.8-6.7L2.5 12l6.7-2.8L12 2.5Z"/></svg></span>';
}
function groupAvatar(size='') {
    return '<span class="conversation-symbol group-avatar '+size+'" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="7.2" r="3"/><circle cx="5.1" cy="9" r="2"/><circle cx="18.9" cy="9" r="2"/><path d="M6.4 20c0-3.2 2.2-5.4 5.6-5.4s5.6 2.2 5.6 5.4M2 19c0-2.5 1.3-4.1 3.4-4.6m16.6 4.6c0-2.5-1.3-4.1-3.4-4.6"/></svg></span>';
}
function directStaff(chat) {
    if(!chat?.direct_key) return null;
    const peer=Number(chat.direct_key.split(':').find(id=>Number(id)!==state.user.id));
    return state.staff.find(person=>person.id===peer)||null;
}
function conversationTitle(chat) {
    return chat.kind==='direct'?(directStaff(chat)?.name||chat.title):chat.title;
}
function conversationRow(chat,selected) {
    const person=chat.kind==='direct'?directStaff(chat):null;
    const subtitle=person?roles[person.role]:(chat.kind==='group'?'Групповой чат · '+(chat.member_count||0)+' участников':chat.kind==='assistant'?'Помощник':'Обсуждение задачи');
    return '<button class="conversation" aria-pressed="'+selected+'" data-action="chat" data-id="'+chat.id+'">'+
        (person?contactAvatar(person,'conversation-avatar'):chat.kind==='assistant'?assistantAvatar():chat.kind==='group'?groupAvatar():'<span class="conversation-symbol">▣</span>')+
        '<span class="conversation-copy"><strong>'+esc(conversationTitle(chat))+'</strong><small>'+esc(subtitle)+'</small></span>'+
        (chat.unread?'<b class="conversation-unread">'+chat.unread+'</b>':'')+'</button>';
}
function staffDirectoryRow(person) {
    return '<button class="conversation directory-person" data-action="direct-chat" data-id="'+person.id+'">'+contactAvatar(person,'conversation-avatar')+
        '<span class="conversation-copy"><strong>'+esc(person.name)+'</strong><small>'+esc(roles[person.role])+'</small></span><span class="directory-plus" aria-hidden="true">＋</span></button>';
}
async function chatsPage() {
    const rows=await api('/conversations');
    const chat=rows.find(c=>c.id===state.chatId);
    state.currentChatKind=chat?.kind||null;
    const history=chat?await messages(chat.id):[];
    if(chat) chat.unread=0;
    state.chatUnreadCount=rows.reduce((sum,row)=>sum+Number(row.unread||0),0);
    const peer=chat?.kind==='direct'?directStaff(chat):null;
    const list=rows.filter(c=>state.chatKind==='all'||c.kind===state.chatKind).map(c=>conversationRow(c,chat?.id===c.id)).join('');
    const directory=state.chatKind==='direct'?'<h3 class="chat-section-title">Сотрудники</h3>'+
        state.staff.filter(person=>person.id!==state.user.id).map(staffDirectoryRow).join(''):'';
    const header=chat?.kind==='direct'?'<button class="contact-header" data-action="chat-profile" data-id="'+peer?.id+'">'+contactAvatar(peer,'thread-avatar')+
        '<span><strong>'+esc(conversationTitle(chat))+'</strong><small>'+esc(roles[peer?.role]||'Сотрудник')+'</small></span></button>':
        chat?.kind==='group'?'<button class="contact-header group-header" data-action="group-info" data-id="'+chat.id+'">'+groupAvatar()+'<span><strong>'+esc(chat.title)+'</strong><small>Групповой чат · '+(chat.member_count||0)+' участников</small></span></button>':
        chat?.kind==='assistant'?'<div class="contact-header ai-thread-header">'+assistantAvatar('thread-avatar')+'<strong>ИИ-помощник</strong></div>':
        chat?'<h2>'+esc(conversationTitle(chat))+'</h2>':'';
    return '<div class="chat-layout '+(chat?'has-chat':'')+'" style="--chat-list-width:'+chatListWidth+'px"><aside><div class="switcher" role="group" aria-label="Фильтр чатов">'+segment('Все','chat-filter',state.chatKind==='all','all')+segment('Личные','chat-filter',state.chatKind==='direct','direct')+segment('Группы','chat-filter',state.chatKind==='group','group')+'</div>'+
        (state.user.integrations.ai!=='off'?btn('ИИ-помощник','assistant'):'')+
        list+directory+(!list&&!directory?empty('Пока нет чатов.'):'')+
        '<div class="resize-handle chat-list-resize" data-resize="chat-list" role="separator" aria-orientation="vertical" aria-label="Изменить ширину списка чатов" tabindex="0" aria-valuemin="220" aria-valuemax="480" aria-valuenow="'+chatListWidth+'"></div></aside><section>'+(chat?'<header class="thread-head"><button class="secondary thread-back" data-action="chat-list">‹ Все диалоги</button>'+header+'</header><div class="messages">'+messageList(history)+'</div>'+compose(chat.id,false,chat.kind!=='assistant'):empty('Выберите чат или создайте новый.'))+'</section></div>';
}
function notificationsPage() {
    const kinds={assigned:'Вам назначена задача',due:'Приближается срок',overdue:'Задача просрочена'};
    return '<div class="table">'+
        (state.notifications.map(n=>n.kind==='registration'?'<div class="row'+(n.read_at?'':' notification-unread')+'"><div><strong>Заявка на регистрацию</strong><small>'+esc(n.name)+' · '+esc(n.email)+' · '+esc(roles[n.role])+'</small></div><div class="segments">'+(n.status==='pending'?btn('Одобрить','approve-registration',true,n.id)+btn('Отклонить','reject-registration',false,n.id):esc(n.status==='approved'?'Подтверждена':'Отклонена'))+'</div></div>':'<div class="row'+(n.read_at?'':' notification-unread')+'"><div>'+(n.read_at?'':'<span class="unread-label">Новое</span>')+'<strong>'+kinds[n.kind]+'</strong><small>'+esc(n.title)+(n.owner_name?' · '+esc(n.owner_name):'')+'</small></div><div class="segments">'+
        btn('Открыть','task',false,n.task_id)+(n.read_at?'':btn('Отметить прочитанным','read',false,n.id))+'</div></div>').join('')||empty('Нет уведомлений.'))+'</div>';
}
async function showStaffProfile(id) {
    const person=await api('/staff/'+id+'/profile');
    const matters=person.matters||[];
    dialog.innerHTML='<article class="contact-card"><header class="contact-card-header"><button type="button" class="icon" data-action="close" aria-label="Закрыть">×</button></header>'+
        '<div class="contact-card-person">'+contactAvatar(person,'profile-avatar')+'<h2>'+esc(person.name)+'</h2><p>'+esc(roles[person.role]||'Сотрудник')+'</p></div>'+
        (person.id===state.user.id?'<label class="avatar-upload">Сменить фото профиля<input type="file" accept="image/jpeg,image/png,image/webp" data-avatar-upload><small>JPG, PNG или WebP, до 2 МБ</small></label>'+btn('Редактировать профиль','profile'):'')+
        '<details class="contact-matters"><summary>Дела ведёт · '+matters.length+'</summary>'+
        (matters.length?'<ul>'+matters.map(m=>'<li><strong>'+esc(m.title)+'</strong><small>'+esc(m.client_name)+' · '+esc(m.relation)+'</small></li>').join('')+'</ul>':'<p class="muted">Нет доступных дел.</p>')+'</details></article>';
    if(!dialog.open) dialog.showModal();
}
async function showGroupInfo(id) {
    const chat=await api('/conversations/'+id);
    dialog.innerHTML='<article class="contact-card group-card"><header class="contact-card-header"><button type="button" class="icon" data-action="close" aria-label="Закрыть">×</button></header>'+
        '<div class="contact-card-person">'+groupAvatar('group-profile-symbol')+'<h2>'+esc(chat.title)+'</h2><p>Групповой чат · '+chat.members.length+' участников</p></div>'+
        '<h3>Участники</h3><div class="group-member-list">'+chat.members.map(person=>'<button class="conversation directory-person" data-action="staff-profile" data-id="'+person.id+'">'+contactAvatar(person,'conversation-avatar')+
            '<span class="conversation-copy"><strong>'+esc(person.name)+'</strong><small>'+esc(roles[person.role]||'Сотрудник')+'</small></span></button>').join('')+'</div></article>';
    if(!dialog.open) dialog.showModal();
}
async function settingsPage() {
    const [connections,prefs]=await Promise.all([api('/calendar/connections'),api('/notification-preferences')]);
    state.connections=connections;
    state.prefs=prefs;
    const currentStaff=state.staff.find(person=>person.id===state.user.id)||state.user;
    const leadMatters=state.matters.filter(m=>state.user.role==='admin' && !connections.some(c=>c.matter_id===m.id));
    const calendarControls=state.user.integrations.calendar==='off'?'':
        '<section class="table panel calendar-settings"><h2>Синхронизация календаря</h2>'+
        (leadMatters.length?btn('Подключить дело','connect-calendar',true):'')+
        (connections.map(c=>'<div class="row"><div><strong>'+esc(c.title)+'</strong><small>'+
        (c.synced_at?'Последняя синхронизация '+dateLabel(c.synced_at)+' '+localTime(c.synced_at):'Ожидает синхронизации')+'</small></div>'+
        '<div class="segments">'+btn('Синхронизировать','sync-calendar',false,c.id)+
        (c.mode==='stub'?btn('Тестовый календарь','stub-calendar',false,c.id):'')+btn('Отключить','disconnect-calendar',false,c.id)+'</div></div>').join('')||
        empty('Подключений пока нет.'))+'</section>';
    const names={calendar:'Google Calendar',drive:'Google Drive',ai:'ИИ-помощник',email:'Электронная почта',push:'Push'};
    return '<section class="table panel profile-settings"><h2>Профиль</h2><div class="profile-setting-row">'+contactAvatar(currentStaff,'settings-avatar')+
        '<div><strong>'+esc(state.user.name)+'</strong><small>'+esc(roles[state.user.role])+'</small></div><label class="avatar-upload">Изменить фото<input type="file" accept="image/jpeg,image/png,image/webp" data-avatar-upload><small>JPG, PNG или WebP, до 2 МБ</small></label>'+btn('Редактировать профиль','profile')+'</div></section>'+
        '<div class="table"><div class="row"><strong>'+esc(state.user.name)+'</strong><span>'+roles[state.user.role]+'</span></div>'+
        Object.entries(state.user.integrations).map(([key,value])=>'<div class="row"><span>'+names[key]+'</span><span class="chip">'+(value==='stub'?'Локальный режим':value==='live'?'Внешний сервис':'Отключено')+'</span></div>').join('')+'</div>'+calendarControls+
        '<section class="table panel calendar-settings"><h2>Внешний вид</h2><div class="row"><span>Тема оформления</span><button type="button" class="theme-switch" data-action="toggle-theme" role="switch" aria-checked="'+darkMode+'" aria-label="Тёмная тема '+(darkMode?'включена':'выключена')+'"><svg class="theme-switch-icon sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg><svg class="theme-switch-icon moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 13.2A8.3 8.3 0 0 1 10.8 3.3 8.4 8.4 0 1 0 20.7 13.2Z"/></svg><span class="theme-switch-thumb"></span></button></div></section>'+
        '<section class="table panel calendar-settings"><h2>Каналы уведомлений</h2>'+
        '<div class="row"><span>Email · '+(prefs.email?'Включено':'Выключено')+'</span><span>Push · '+(prefs.push?'Включено':'Выключено')+'</span>'+btn('Изменить','notification-prefs')+'</div></section>'+
        (state.user.role==='admin'?'<section class="table panel calendar-settings"><h2>Сотрудники</h2>'+
        state.staff.map(s=>'<div class="row"><strong>'+esc(s.name)+'</strong><span>'+roles[s.role]+'</span></div>').join('')+'</section>':'');
}
let renderGeneration=0;
async function render() {
    const generation=++renderGeneration;
    if(!state.user) {login();return;}
    const pages={tasks:taskPage,calendar:calendarPage,clients:()=>state.matterId?matterPage():clientsPage(),
        documents:documentsPage,chats:chatsPage,notifications:notificationsPage,settings:settingsPage};
    if(!pages[nav()]) {location.hash='tasks';return;}
    const page=nav();
    const content=await pages[page]();
    if(nav()!==page || generation!==renderGeneration) return;
    shell(content);
    const schedule=app.querySelector('.schedule-scroll');
    if(schedule) schedule.scrollTop=Number(schedule.dataset.firstHour)*schedule.querySelector('.hour-slot').offsetHeight;
    if(nav()==='chats') {
        document.querySelector('.ai-widget')?.remove();
        state.aiWidgetOpen=false;
        const history=app.querySelector('.chat-layout .messages');
        if(history) history.scrollTop=history.scrollHeight;
    } else syncAIWidget();
}
function assistantMessages(rows) {
    return rows.map(message=>'<article class="ai-widget-message '+(message.staff_id===state.user.id?'own':'')+'"><p>'+formatMessage(message.body)+'</p><time>'+localTime(message.sent_at)+'</time></article>').join('')||
        '<p class="ai-widget-empty">Напишите вопрос — история сохранится в рабочем чате.</p>';
}
function syncAIWidget() {
    if(!state.user||state.user.integrations.ai==='off') {document.querySelector('.ai-widget')?.remove();return;}
    let root=document.querySelector('.ai-widget');
    if(!root) {root=document.createElement('div');root.className='ai-widget';document.body.append(root);}
    root.innerHTML='<section class="ai-widget-panel" '+(state.aiWidgetOpen?'':'hidden')+' aria-label="Чат с ИИ-помощником">'+
        '<header><div><strong>ИИ-помощник</strong><small>История сохраняется в чатах <span class="brand-name">Lawan</span></small></div><button type="button" data-ai-widget-action="close" aria-label="Свернуть чат">×</button></header>'+
        '<div class="ai-widget-messages">'+assistantMessages(state.aiWidgetRows)+'</div>'+
        (state.aiWidgetOpen&&state.aiConversationId?'<form class="compose" data-conversation="'+state.aiConversationId+'" data-ai-widget-compose><input name="body" maxlength="4000" required placeholder="Написать сообщение…" aria-label="Сообщение ИИ-помощнику"><button class="primary" aria-label="Отправить">➤</button></form>':'<p class="ai-widget-loading">'+(state.aiWidgetOpen?'Открываю чат…':'')+'</p>')+
        '</section><button type="button" class="ai-widget-launcher" data-ai-widget-action="toggle" aria-label="Открыть чат с ИИ" aria-expanded="'+state.aiWidgetOpen+'">✦</button>';
}
async function toggleAIWidget() {
    state.aiWidgetOpen=!state.aiWidgetOpen;
    syncAIWidget();
    if(!state.aiWidgetOpen) return;
    const chats=await api('/conversations');
    let chat=chats.find(row=>row.kind==='assistant');
    if(!chat) chat=await api('/conversations','POST',{kind:'assistant'});
    state.aiConversationId=chat.id;
    state.aiWidgetRows=await messages(chat.id);
    syncAIWidget();
    const list=document.querySelector('.ai-widget-messages');
    if(list) list.scrollTop=list.scrollHeight;
    document.querySelector('.ai-widget input')?.focus();
}
async function done() {
    if(dialog.open) dialog.close();
    await refresh();
    await render();
}
function requireMatters() {
    if(!state.matters.length) throw new Error('Сначала создайте клиента и откройте дело.');
}
async function showTask(id) {
    const t=state.tasks.find(row=>row.id===id);
    if(!t) throw new Error('Задача недоступна.');
    const editable=manage(t)||t.owner_id===state.user.id;
    const [team,c,activity,docs,dependencies]=await Promise.all([api('/matters/'+t.matter_id+'/team?tasks=1'),api('/tasks/'+id+'/conversation','POST'),
        api('/tasks/'+id+'/activity'),api('/documents'),api('/tasks/'+id+'/dependencies')]);
    state.openTask=id;
    const history=await messages(c.id);
    const teamChoices=options(state.user.role==='admin'?state.staff:team,s=>s.name,t.owner_id);
    const status=Object.entries(lanes).map(([value,text])=>'<option value="'+value+'" '+(t.status===value?'selected':'')+'>'+text+'</option>').join('');
    form(t.title,'<p class="muted">'+esc(t.client_name+' · '+t.matter_title)+'</p>'+
        (editable?select('Статус','status',status)+input('Срок','dueOn','date',t.due_on,false)+input('Время срока (МСК)','dueTime','time',t.due_time?.slice(0,5)||'',false)+fillPicker(t.calendar_color)+(manage(t)?select('Исполнитель','ownerId',teamChoices)+'<div class="segments">'+btn('Подобрать юриста','suggest',false,t.matter_id)+btn('Автоназначение','auto-assign',false,t.id)+'</div>':''):'<p>Срок: '+(t.due_on?esc(t.due_on+(t.due_time?' · '+t.due_time.slice(0,5)+' МСК':'')):'не указан')+'</p>'),
        async values=>{if(editable) await api('/tasks/'+id,'PATCH',{...values,version:t.version});await done();},editable?'Сохранить':'Закрыть');
    const dependenciesPanel='<h2>Зависимости</h2>'+dependencies.map(row=>'<div class="row">'+btn(esc(row.title),'task',false,row.id)+
        (editable?btn('Убрать','remove-dependency',false,row.id):'')+'</div>').join('')+
        (editable?btn('+ Зависимость','dependency',false,id):'');
    dialog.insertAdjacentHTML('beforeend','<section class="task-discussion">'+dependenciesPanel+'<h2>Обсуждение</h2><div class="messages">'+messageList(history)+'</div>'+compose(c.id,true,false)+
        '<h2>Документы</h2>'+docs.filter(d=>d.task_ids.includes(id)).map(d=>'<p><a href="/api/v1/documents/'+d.id+'/content">'+esc(d.name)+'</a></p>').join('')+
        '<h2>История</h2>'+activity.map(a=>'<p>'+esc(a.name)+' · '+dateLabel(a.created_at)+' · '+esc(lanes[a.snapshot.status])+'</p>').join('')+'</section>');
}
const actions={
    profile:openProfile,
    'toggle-nav':()=>setRailCompact(!railCompact),
    'toggle-theme':()=>{toggleTheme();return render();},
    close:()=>dialog.close(),
    'close-message-dialog':()=>messageActionDialog.close(),
    logout:async()=>{await api('/sessions/current','DELETE');location.reload();},
    all:()=>{state.taskTab='all';return render();},
    mine:()=>{state.taskTab='mine';return render();},
    board:()=>{state.view='board';return render();},
    gantt:()=>{state.view='gantt';return render();},
    period:id=>{state.period=id;return render();},
    'pick-date':id=>{
        state.day=calendarDate(id);
        if(!['month','week','day'].includes(state.period)) state.period='month';
        planner.preview=true;
        return render();
    },
    'close-preview':()=>{planner.preview=false;return render();},
    'mini-prev':()=>{state.period='month';return shift(-1);},
    'mini-next':()=>{state.period='month';return shift(1);},
    'slot-event':hour=>{requireMatters();eventForm(null,hour);},
    'open-month':id=>{state.day=calendarDate(id);state.period='month';return render();},
    'open-day':id=>{state.day=calendarDate(id);state.period='day';return render();},
    'reset-fill':(id,button)=>{
        const form=button.form;
        form.elements.calendarColor.value='';
        form.querySelector('[data-task-fill]').value=defaultCalendarFill;
    },
    'slot-task':time=>actions['new-task'](time),
    today:()=>{state.day=calendarDate(moscowStamp(Date.now()).slice(0,10));return render();},
    previous:()=>shift(-1),
    next:()=>shift(1),
    task:async id=>{if(!state.tasks.some(t=>t.id===Number(id))) await refresh();return showTask(Number(id));},
    'new-task':async (time='')=>{
        await refresh();
        if(!state.taskMatters.length) throw new Error('Сначала откройте доступное дело.');
        form('Новая задача',input('Название','title')+select('Дело','matterId',options(state.taskMatters,m=>m.title,(nav()==='calendar'?calendarMatter():state.boardMatterId||state.matterId)))+
            (mayOpen()?select('Исполнитель','ownerId',options(state.staff,s=>s.name,state.user.id)):'')+input('Начало','startsOn','date','',false)+input('Срок','dueOn','date',nav()==='calendar'?iso(state.day):'',false)+input('Время срока (МСК)','dueTime','time',time,false)+fillPicker(null)+
            select('Приоритет','priority','<option value="normal">Обычный</option><option value="high">Высокий</option>'),
        async values=>{await api('/tasks','POST',values);await done();},'Создать');
    },
    dependency:id=>{
        const task=state.tasks.find(t=>t.id===Number(id));
        const choices=state.tasks.filter(t=>t.matter_id===task.matter_id && t.id!==task.id);
        if(!choices.length) throw new Error('В этом деле пока нет другой задачи.');
        form('Добавить зависимость',select('Предшествующая задача','dependency',options(choices,t=>t.title)),
            async values=>{await api('/tasks/'+task.id+'/dependencies/'+values.dependency,'PUT');await showTask(task.id);});
    },
    'remove-dependency':async id=>{
        await api('/tasks/'+state.openTask+'/dependencies/'+id,'DELETE');
        await showTask(state.openTask);
    },
    'notification-prefs':()=>form('Каналы уведомлений',
        '<label class="check"><input type="checkbox" name="email" '+(state.prefs.email?'checked':'')+'> Email</label>'+
        '<label class="check"><input type="checkbox" name="push" '+(state.prefs.push?'checked':'')+'> Push</label>',
        async values=>{const push=values.push==='on';await setPush(push);await api('/notification-preferences','PUT',{email:values.email==='on',push});await done();}),
    'new-staff':()=>form('Добавить сотрудника',input('Имя','name')+input('Почта','email','email')+input('Временный пароль от 12 символов','password','password')+
        select('Роль','role',Object.entries(roles).map(([key,name])=>'<option value="'+key+'">'+name+'</option>').join(''))+
        input('Опыт через запятую','skills','text','',false),async values=>{await api('/staff','POST',values);await done();},'Добавить'),
    'new-event':()=>{
        requireMatters();
        eventForm(null);
    },
    'connect-calendar':()=>{
        const candidates=state.matters.filter(m=>state.user.role==='admin'&&!state.connections.some(c=>c.matter_id===m.id));
        form('Подключить календарь',select('Дело','matterId',options(candidates,m=>m.title)),async values=>{
            const result=await api('/calendar/connections','POST',values);
            if(result.url) {location.assign(result.url);return;}
            await done();
        },'Подключить');
    },
    'disconnect-calendar':id=>form('Отключить календарь','<p>События в <span class="brand-name">Lawan</span> сохранятся.</p>',async()=>{
        await api('/calendar/connections/'+id,'DELETE');
        await done();
    },'Отключить'),
    'sync-calendar':id=>syncForm(id,{}),
    'stub-calendar':stubForm,
    'stub-remove':async(id,node)=>{
        await api('/calendar/connections/'+node.closest('form').dataset.connection+'/stub-events','DELETE',{id});
        await stubForm(node.closest('form').dataset.connection);
    },
    'export-event':async id=>{
        const event=state.events.find(e=>e.id===Number(id));
        const connections=await api('/calendar/connections');
        const connection=connections.find(c=>c.matter_id===event.matter_id);
        if(!connection) throw new Error('Подключите календарь для этого дела в настройках.');
        await api('/calendar/connections/'+connection.id+'/events','POST',{eventId:event.id});
        await syncForm(connection.id,{});
    },
    event:id=>eventForm(state.events.find(e=>e.id===Number(id))),
    'delete-event':async id=>{await api('/events/'+id,'DELETE');await done();},
    clients:()=>{state.clientId=null;state.matterId=null;return render();},
    client:id=>{state.clientId=Number(id);state.matterId=null;return render();},
    matter:id=>{state.matterId=Number(id);return render();},
    'new-client':()=>form('Новый клиент',input('Имя или название','name')+input('Группа','category','text','',false)+input('Контакт','contact','text','',false),
        async values=>{const c=await api('/clients','POST',values);state.clientId=c.id;await done();},'Создать'),
    'new-matter':()=>form('Новое дело',input('Название','title')+textarea('Описание','description'),
        async values=>{const m=await api('/matters','POST',{...values,clientId:state.clientId});state.matterId=m.id;await done();},'Открыть дело'),
    team:id=>form('Добавить участника',select('Сотрудник','staffId',options(state.staff,s=>s.name)),async values=>{
        await api('/matters/'+id+'/team/'+values.staffId,'PUT');
        await done();
    }),
    suggest:async id=>{
        const team=await api('/matters/'+id+'/team?tasks=1');
        const title=(state.taskMatters.find(m=>m.id===Number(id))?.description||'').toLowerCase();
        const ranked=team.filter(s=>s.role==='lawyer').map(s=>({...s,score:s.skills.filter(skill=>title.includes(skill.toLowerCase())).length}))
            .sort((a,b)=>b.score-a.score||a.load-b.load||a.name.localeCompare(b.name,'ru'));
        if(!ranked.length) throw new Error('В команде дела пока нет юристов.');
        const recipient=dialog.querySelector('[name=ownerId]');
        if(recipient) recipient.value=ranked[0].id;
        showError(ranked[0].name+' · открытых задач по делу: '+ranked[0].load+(ranked[0].score?' · совпадения по опыту: '+ranked[0].score:''));
    },
    'auto-assign':id=>{
        const t=state.tasks.find(row=>row.id===Number(id));
        form('Автоматически назначить задачу','<p>Система выберет юриста из команды дела по совпадению опыта и текущей нагрузке.</p>',async()=>{
            const result=await api('/tasks/'+id+'/auto-assign','POST',{version:t.version});
            await done();
            showError(new Error('Исполнитель · '+result.candidate.name));
        },'Назначить');
    },
    'ai-brief':()=>generate('brief'),
    'ai-report':()=>generate('report'),
    'ai-tasks':()=>generate('tasks'),
    'apply-ai':async id=>{
        const team=await api('/matters/'+state.matterId+'/team');
        form('Назначить предложенную задачу',select('Исполнитель','ownerId',options(team,s=>s.name)),
            async values=>{await api('/ai/'+id+'/apply','POST',values);await done();},'Назначить');
    },
    'folder-filter':id=>{state.folderId=Number(id);return render();},
    'folder-drive':id=>{
        const folder=state.folders.find(row=>row.id===Number(id));
        const enabled=!folder.drive_enabled;
        form(enabled?'Подключить папку к Google Drive':'Отключить Google Drive',
            enabled?'<p>Новые версии в этой папке будут копироваться на настроенный диск Google.</p>':'<p>Ранее загруженные копии сохранятся на диске.</p>',
            async()=>{await api('/folders/'+id+'/drive','PATCH',{enabled});await done();},enabled?'Подключить':'Отключить');
    },
    'new-folder':()=>{
        requireMatters();
        form('Новая папка',select('Дело','matterId',options(state.matters,m=>m.title))+input('Название','name'),
            async values=>{await api('/folders','POST',values);await done();},'Создать');
    },
    upload:uploadForm,
    'document-detail':documentDetails,
    'new-version':id=>form('Новая версия',input('Файл до 5 МБ','file','file'),async(values,node)=>{
        const file=node.elements.file.files[0];
        await api('/documents/'+id+'/versions','POST',{name:file.name,content:await fileContent(file)});
        await render();
        await documentDetails(id);
    },'Загрузить'),
    'chat-list':()=>{state.chatId=null;state.replyTo=null;state.replyQuote='';state.replyName='';return render();},
    'chat-filter':id=>{state.chatKind=id;return render();},
    chat:id=>{state.chatId=Number(id);state.replyTo=null;state.replyQuote='';state.replyName='';return render();},
    'direct-chat':async id=>{
        const row=await api('/conversations','POST',{kind:'direct',members:[id]});
        state.chatId=row.id;state.chatKind='direct';await render();
    },
    'chat-profile':id=>showStaffProfile(id),
    'staff-profile':id=>showStaffProfile(id),
    'group-info':id=>showGroupInfo(id),
    'new-chat':()=>{
        const staff=state.staff.filter(s=>s.id!==state.user.id);
        const members=staff.map(s=>'<label class="chat-member-choice"><input type="checkbox" name="members" value="'+s.id+'">'+contactAvatar(s,'conversation-avatar')+
            '<span class="conversation-copy"><strong>'+esc(s.name)+'</strong><small>'+esc(roles[s.role]||'Сотрудник')+'</small></span></label>').join('');
        form('Новый чат',select('Тип','kind','<option value="direct">Личный</option><option value="group">Групповой</option>')+
            input('Название группы (необязательно)','title','text','',false)+'<div class="chat-member-picker"><strong>Участники</strong>'+members+'</div>',
            async (values,node)=>{
                const selected=new FormData(node).getAll('members');
                if(values.kind==='direct'&&selected.length!==1) throw new Error('Для личного чата выбери одного сотрудника.');
                if(values.kind==='group'&&!selected.length) throw new Error('Выбери хотя бы одного участника группы.');
                const result=await api('/conversations','POST',{kind:values.kind,title:values.title,members:selected});
                state.chatId=result.id;state.chatKind=values.kind;await done();
            },'Создать');
    },
    assistant:async()=>{const row=await api('/conversations','POST',{kind:'assistant'});state.chatId=row.id;state.chatKind='all';await render();},
    reply:(id,node)=>setReplyFromBubble(node.closest('[data-message-id]')),
    'cancel-reply':(id,node)=>{const form=node.closest('.compose');state.replyTo=null;state.replyQuote='';state.replyName='';form?.querySelector('.reply-compose-preview')?.remove();form?.querySelector('textarea[name="body"]')?.focus();},
    'message-context-action':(id,node)=>handleMessageContextAction(node.dataset.op).catch(showError),
    'message-readers-back':()=>{
        const msg=state.contextMessage,point=state.contextMenuPosition||{x:16,y:16};
        const bubble=msg&&document.querySelector('[data-message-id="'+msg.id+'"][data-conversation-id="'+msg.conversationId+'"]');
        if(bubble) openMessageMenu(bubble,point.x,point.y);
    },
    'cancel-message-edit':(id,node)=>cancelMessageEdit(node.closest('.compose')),
    'edit-message':(id,node)=>editMessage(node.closest('[data-message-id]')),
    'delete-message':(id,node)=>requestMessageDelete(node.closest('[data-message-id]')),
    'delete-message-mode':(id,node)=>deleteMessage(Number(id),node.dataset.scope,Boolean(messageActionDialog.querySelector('[name="rememberDelete"]')?.checked)),
    'reset-delete-choice':()=>{try{localStorage.removeItem('lawan.chat.delete-scope');}catch{};closeMessageMenu();openDeleteDialog(state.contextMessage);},
    'approve-registration':async id=>{await api('/registration/'+id,'PATCH',{status:'approved'});await done();},
    'reject-registration':async id=>{await api('/registration/'+id,'PATCH',{status:'rejected'});await done();},
    read:async id=>{await api('/notifications/'+id,'PATCH',{});await done();}
};
function shift(amount) {
    const d=state.day;
    if(state.period==='year') state.day=new Date(d.getFullYear()+amount,d.getMonth(),1,12);
    else if(['month','agenda'].includes(state.period)) state.day=new Date(d.getFullYear(),d.getMonth()+amount,1,12);
    else state.day=new Date(d.getFullYear(),d.getMonth(),d.getDate()+amount*(state.period==='week'?7:1),12);
    return render();
}
function localDateTime(value) {
    if(!value) return '';
    const date=new Date(value);
    return iso(date)+'T'+String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
}
function eventForm(event,hour='09:00') {
    const start=iso(state.day)+'T'+hour;
    const end=moscowStamp(new Date(start+':00+03:00').getTime()+30*60000);
    const editable=!event||event.created_by===state.user.id||manage(state.matters.find(m=>m.id===event.matter_id));
    const fields=(event?'':select('Дело','matterId',options(state.matters,m=>m.title,calendarMatter())))+input('Название','title','text',event?.title||'')+
        input('Начало (МСК)','startsAt','datetime-local',event?moscowStamp(event.starts_at):start)+input('Окончание (МСК)','endsAt','datetime-local',event?moscowStamp(event.ends_at):end)+
        (event&&editable?'<div class="segments">'+btn('Удалить событие','delete-event',false,event.id)+(state.user.integrations.calendar!=='off'&&state.user.role==='admin'?btn('Синхронизировать с календарём','export-event',false,event.id):'')+'</div>':'');
    form(event?'Событие':'Новое событие',fields,async values=>{
        if(editable) await api('/events'+(event?'/'+event.id:''),event?'PATCH':'POST',{...values,startsAt:new Date(values.startsAt+':00+03:00').toISOString(),endsAt:new Date(values.endsAt+':00+03:00').toISOString()});
        await done();
    },editable?'Сохранить':'Закрыть');
}
async function generate(kind) {
    await api('/matters/'+state.matterId+'/ai','POST',{kind});
    await render();
}
async function syncForm(id, resolution) {
    const data=await api('/calendar/connections/'+id+'/sync','POST',resolution);
    if(!data.conflicts.length) {
        await done();
        showError(new Error('Календарь синхронизирован.'));
        return;
    }
    const conflict=data.conflicts[0];
    const describe=value=>value?esc(value.title+' · '+new Date(value.startsAt).toLocaleString('ru-RU')+' — '+new Date(value.endsAt).toLocaleString('ru-RU')):'Удалено';
    if(conflict.unsupported) {
        await done();
        throw new Error('Измените тип события во внешнем календаре. Поддерживаются события с временем начала и окончания.');
    }
    form('Конфликт календаря','<p><span class="brand-name">Lawan</span> · '+describe(conflict.local)+'</p><p>Внешний календарь · '+describe(conflict.remote)+'</p>'+
        select('Выберите версию','choice','<option value="local" class="brand-name">Оставить Lawan</option><option value="remote">Оставить внешний календарь</option>'),
        values=>syncForm(id,{eventId:conflict.id,choice:values.choice}),'Применить');
}
async function stubForm(id) {
    const rows=await api('/calendar/connections/'+id+'/stub-events');
    const choices='<option value="">Создать событие</option>'+rows.map(row=>'<option value="'+esc(row.id)+'">'+esc(row.summary)+'</option>').join('');
    form('Тестовый внешний календарь',select('Событие','id',choices).replace(' required','')+
        input('Название','title')+input('Начало','startsAt','datetime-local')+input('Окончание','endsAt','datetime-local')+
        '<div class="segments">'+rows.map(row=>btn('Удалить '+esc(row.summary),'stub-remove',false,esc(row.id))).join('')+'</div>',
        async values=>{
            await api('/calendar/connections/'+id+'/stub-events','POST',{...values,startsAt:new Date(values.startsAt).toISOString(),endsAt:new Date(values.endsAt).toISOString()});
            await stubForm(id);
        });
    const controls=dialog.querySelector('form').elements;
    controls.id.form.dataset.connection=id;
    controls.id.onchange=()=>{
        const row=rows.find(item=>item.id===controls.id.value);
        controls.title.value=row?.summary||'';
        controls.startsAt.value=localDateTime(row?.start.dateTime);
        controls.endsAt.value=localDateTime(row?.end.dateTime);
    };
}
async function setPush(enabled) {
    if(state.user.integrations.push!=='live') return;
    if(!enabled) {
        await api('/push/subscription','DELETE');
        return;
    }
    if(!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
        throw new Error('Для push нужен поддерживаемый браузер и защищённый адрес.');
    const permission=await Notification.requestPermission();
    if(permission!=='granted') throw new Error('Разрешите уведомления в браузере.');
    await navigator.serviceWorker.register('/sw.js');
    const registration=await navigator.serviceWorker.ready;
    let subscription=await registration.pushManager.getSubscription();
    const {publicKey}=await api('/push/config');
    const encoded=publicKey.replace(/-/g,'+').replace(/_/g,'/');
    const key=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const prior=subscription?.options.applicationServerKey;
    if(subscription && (!prior || new Uint8Array(prior).some((byte,i)=>byte!==key[i]))) {
        await subscription.unsubscribe();
        subscription=null;
    }
    subscription=subscription || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
    await api('/push/subscription','PUT',subscription.toJSON());
}
function fileContent(file) {
    return fileContentWithLimit(file,5*1024*1024);
}
function fileContentWithLimit(file,maxBytes) {
    if(file.size>maxBytes) throw new Error('Файл превышает допустимый размер.');
    return new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=reject;
        reader.readAsDataURL(file);
    });
}
async function documentDetails(id) {
    const doc=state.documents.find(row=>row.id===Number(id));
    const versions=await api('/documents/'+id+'/versions');
    const tasks=state.tasks.filter(t=>t.matter_id===doc.matter_id && !doc.task_ids.includes(t.id));
    const links=state.tasks.filter(t=>doc.task_ids.includes(t.id));
    form(doc.name,'<h2>Версии</h2>'+versions.map(v=>'<div class="row"><a href="/api/v1/documents/'+id+'/versions/'+v.id+'/content">'+
        esc(v.sequence+' · '+v.name)+'</a><small>'+dateLabel(v.uploaded_at)+(v.actor?' · '+esc(v.actor):'')+'</small></div>').join('')+
        btn('+ Новая версия','new-version',false,id)+'<h2>Связанные задачи</h2>'+links.map(t=>btn(esc(t.title),'task',false,t.id)).join('')+
        (tasks.length?select('Добавить связь','taskId',options(tasks,t=>t.title)):''),
        async values=>{
            if(values.taskId) await api('/documents/'+id+'/task-links/'+values.taskId,'PUT');
            await render();
            await documentDetails(id);
        },tasks.length?'Связать':'Обновить');
}
function uploadForm() {
    requireMatters();
    const filters='<label>Папка<select name="folderId"></select></label><label>Задача<select name="taskId"></select></label>';
    form('Загрузить документ',select('Дело','matterId',options(state.matters,m=>m.title))+filters+input('Файл до 5 МБ','file','file'),
        async (values,node)=>{
            const file=node.elements.file.files[0];
            const encoded=await fileContent(file);
            await api('/documents','POST',{matterId:values.matterId,folderId:values.folderId,taskId:values.taskId,name:file.name,content:encoded});
            await done();
        },'Загрузить');
    const fields=dialog.querySelector('form').elements;
    function update() {
        const id=Number(fields.matterId.value);
        fields.folderId.innerHTML='<option value="">Корневая папка</option>'+options(state.folders.filter(f=>f.matter_id===id),f=>f.name);
        fields.taskId.innerHTML='<option value="">Без задачи</option>'+options(state.tasks.filter(t=>t.matter_id===id),t=>t.title);
    }
    fields.matterId.onchange=update;
    update();
}

let activeResize = null;
function applyResizeValue(kind, value, persist = false) {
    const min = kind === 'sidebar' ? 176 : 220;
    const max = kind === 'sidebar' ? 360 : 480;
    const next = Math.max(min, Math.min(max, Math.round(value)));
    if (kind === 'sidebar') {
        railWidth = next;
        document.querySelector('.layout')?.style.setProperty('--rail-expanded-width', next+'px');
        try { if (persist) localStorage.setItem('lawan.nav.width', String(next)); } catch {}
    } else {
        chatListWidth = next;
        document.querySelector('.chat-layout')?.style.setProperty('--chat-list-width', next+'px');
        try { if (persist) localStorage.setItem('lawan.chat-list.width', String(next)); } catch {}
    }
    document.querySelector('[data-resize="'+kind+'"]')?.setAttribute('aria-valuenow', String(next));
    return next;
}
document.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-resize]');
    if (!handle || event.button !== 0 || (handle.dataset.resize === 'sidebar' && railCompact)) return;
    const kind = handle.dataset.resize;
    activeResize = { kind, startX: event.clientX, startWidth: kind === 'sidebar' ? railWidth : chatListWidth };
    document.body.classList.add('is-resizing');
    handle.setPointerCapture?.(event.pointerId);
    event.preventDefault();
});
document.addEventListener('pointermove', event => {
    if (activeResize) applyResizeValue(activeResize.kind, activeResize.startWidth + event.clientX - activeResize.startX);
});
function finishResize() {
    if (!activeResize) return;
    applyResizeValue(activeResize.kind, activeResize.kind === 'sidebar' ? railWidth : chatListWidth, true);
    activeResize = null;
    document.body.classList.remove('is-resizing');
}
document.addEventListener('pointerup', finishResize);
document.addEventListener('pointercancel', finishResize);
document.addEventListener('keydown', event => {
    const handle = event.target.closest('[data-resize]');
    if (!handle) return;
    const kind = handle.dataset.resize;
    const current = kind === 'sidebar' ? railWidth : chatListWidth;
    if (event.key === 'Home') {
        event.preventDefault();
        applyResizeValue(kind, kind === 'sidebar' ? 216 : 300, true);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        applyResizeValue(kind, current + (event.key === 'ArrowRight' ? 12 : -12), true);
    }
});

function setReplyFromBubble(bubble, quote='') {
    if(!bubble) return;
    state.replyTo=Number(bubble.dataset.messageId);
    state.replyQuote=String(quote||bubble.dataset.messageBody||'Вложение').slice(0,1000);
    state.replyName=bubble.querySelector('.message-author')?.textContent||'сообщение';
    const form=bubble.closest('.task-discussion,.chat-layout')?.querySelector('.compose');
    if(!form) return;
    form.querySelector('.reply-compose-preview')?.remove();
    form.insertAdjacentHTML('afterbegin',replyPreviewMarkup());
    form.querySelector('textarea[name="body"]')?.focus();
}
const menuIcons={
    reply:'<path d="M9 14 4 9l5-5"/><path d="M4 9h9a6 6 0 0 1 6 6v2"/>',
    copy:'<path d="M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3"/><path d="M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/>',
    quote:'<path d="M4 7h16M4 12h10M4 17h7"/><path d="m17 15 3 2-3 2"/>',
    edit:'<path d="M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m14 6 4 4M8 16l-1 4 4-1L21 9l-4-4Z"/>',
    read:'<path d="m2 12 4 4L16 6"/><path d="m9 12 4 4 9-10"/>',
    trash:'<path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6m4 4v7m6-7v7"/>'
};
function contextItem(op,label,iconName,danger=false) {
    return '<button type="button" class="message-menu-item'+(danger?' danger':'')+(iconName?' has-icon':'')+'" data-action="message-context-action" data-op="'+op+'">'+(iconName?'<svg viewBox="0 0 24 24" aria-hidden="true">'+menuIcons[iconName]+'</svg>':'')+'<span>'+label+'</span>'+(op==='readers'?'<span class="menu-chevron" aria-hidden="true">›</span>':'')+'</button>';
}
function deleteScopePreference() { try { return localStorage.getItem('lawan.chat.delete-scope')||''; } catch { return ''; } }
function closeMessageMenu() { document.querySelector('.message-context-menu')?.remove(); }
function openMessageMenu(bubble,x,y,selected='') {
    closeMessageMenu();
    state.contextMessage={id:Number(bubble.dataset.messageId),conversationId:Number(bubble.dataset.conversationId),staffId:Number(bubble.dataset.staffId)||null,body:bubble.dataset.messageBody||'',name:bubble.querySelector('.message-author')?.textContent||'',quote:selected,isTask:Boolean(bubble.closest('.task-discussion'))};
    state.contextMenuPosition={x,y};
    const own=state.contextMessage.staffId===state.user.id;
    const selection=Boolean(selected);
    const items=selection?contextItem('quote-selection','Цитата','quote')+contextItem('copy-selection','Скопировать выделенное','copy'):
        contextItem('reply-message','Ответить','reply')+(state.contextMessage.body?contextItem('copy-message','Копировать','copy'):'')+
        (!bubble.classList.contains('deleted')&&own?contextItem('edit-message','Редактировать','edit'):'')+
        (!state.contextMessage.isTask&&state.currentChatKind==='group'&&!bubble.classList.contains('deleted')?contextItem('readers','Прочитали','read'):'')+
        (!bubble.classList.contains('deleted')?contextItem('delete-message','Удалить','trash',true):'')+
        (deleteScopePreference()?contextItem('reset-delete-choice','Сменить способ удаления','trash'):'');
    const menu=document.createElement('div');
    menu.className='message-context-menu'+(matchMedia('(max-width: 650px)').matches?' mobile':'');
    menu.setAttribute('role','menu');
    menu.innerHTML=items;
    (bubble.closest('dialog')||document.body).append(menu);
    if(!menu.classList.contains('mobile')) {
        menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';
        menu.style.top=Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';
    }
}
function messageBubbleFromSelection() {
    const selection=getSelection();
    const node=selection?.anchorNode;
    return node?(node.nodeType===Node.ELEMENT_NODE?node:node.parentElement)?.closest('.bubble[data-message-id]'):null;
}
async function copyMessageText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
        const field=document.createElement('textarea');field.value=text;field.style.position='fixed';field.style.opacity='0';
        document.body.append(field);field.select();document.execCommand('copy');field.remove();
    }
}
async function editMessage(bubble) {
    if(!bubble||Number(bubble.dataset.staffId)!==state.user.id) return;
    const original=bubble.dataset.messageBody||'';
    state.editingMessage={id:Number(bubble.dataset.messageId),conversationId:Number(bubble.dataset.conversationId),body:original,isTask:Boolean(bubble.closest('.task-discussion'))};
    if(state.editingMessage.isTask) await showTask(state.openTask); else await render();
    const textarea=document.querySelector((state.editingMessage?.isTask?'.task-discussion':' .chat-layout')+' .compose textarea[name="body"]');
    textarea?.focus();
    textarea?.setSelectionRange(textarea.value.length,textarea.value.length);
}
async function refreshMessageSurface(form) {
    if(form?.hasAttribute('data-task-compose')) { await showTask(state.openTask); document.querySelector('.task-discussion .compose textarea[name="body"]')?.focus(); }
    else { await render(); document.querySelector('.chat-layout .compose textarea[name="body"]')?.focus(); }
}
async function openMessageReaders() {
    const msg=state.contextMessage;
    if(!msg||msg.isTask||state.currentChatKind!=='group') return;
    const readers=await api('/conversations/'+msg.conversationId+'/messages/'+msg.id+'/readers');
    closeMessageMenu();
    const menu=document.createElement('div');
    const mobile=matchMedia('(max-width: 650px)').matches;
    menu.className='message-context-menu message-readers-menu'+(mobile?' mobile':'');
    menu.setAttribute('role','menu');
    menu.innerHTML='<button type="button" class="message-menu-item readers-back" data-action="message-readers-back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg><span>Прочитали</span></button>'+
        (readers.length?readers.map(person=>'<div class="message-reader-row">'+(person.has_avatar?'<img src="/api/v1/staff/'+person.id+'/avatar" alt="">':'<span class="message-reader-initials">'+esc(initials(person.name))+'</span>')+'<span><strong>'+esc(person.name)+'</strong><small>'+new Date(person.read_at).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+'</small></span></div>').join(''):'<p class="message-readers-empty">Пока никто не прочитал.</p>');
    document.body.append(menu);
    if(!mobile) {
        const point=state.contextMenuPosition||{x:16,y:16};
        menu.style.left=Math.max(8,Math.min(point.x,innerWidth-menu.offsetWidth-8))+'px';
        menu.style.top=Math.max(8,Math.min(point.y,innerHeight-menu.offsetHeight-8))+'px';
    }
}
async function cancelMessageEdit(form) {
    const isTask=form?.hasAttribute('data-task-compose');
    state.editingMessage=null;
    if(isTask) { await showTask(state.openTask); document.querySelector('.task-discussion .compose textarea[name="body"]')?.focus(); }
    else { await render(); document.querySelector('.chat-layout .compose textarea[name="body"]')?.focus(); }
}
async function handleMessageContextAction(op) {
    const msg=state.contextMessage;
    if(!msg) return;
    const bubble=document.querySelector('[data-message-id="'+msg.id+'"][data-conversation-id="'+msg.conversationId+'"]');
    closeMessageMenu();
    if(op==='reply-message') return setReplyFromBubble(bubble);
    if(op==='quote-selection') return setReplyFromBubble(bubble,msg.quote);
    if(op==='copy-selection') return copyMessageText(msg.quote);
    if(op==='copy-message') return copyMessageText(msg.body);
    if(op==='edit-message') return editMessage(bubble);
    if(op==='readers') return openMessageReaders();
    if(op==='delete-message') return requestMessageDelete(msg);
    if(op==='reset-delete-choice') { try { localStorage.removeItem('lawan.chat.delete-scope'); } catch {} return openDeleteDialog(msg); }
}
function requestMessageDelete(message) {
    const preferred=deleteScopePreference();
    const own=Number(message?.staffId??message?.dataset?.staffId)===state.user.id;
    if(preferred && (preferred==='self'||own)) return deleteMessage(Number(message?.id??message?.dataset?.messageId),preferred,true);
    state.contextMessage={id:Number(message?.id??message?.dataset?.messageId),conversationId:Number(message?.conversationId??message?.dataset?.conversationId),staffId:Number(message?.staffId??message?.dataset?.staffId)||null,body:message?.body??message?.dataset?.messageBody??'',name:message?.name||'',isTask:Boolean(message?.isTask??message?.closest?.('.task-discussion'))};
    return openDeleteDialog(state.contextMessage);
}
function openDeleteDialog(message) {
    if(!message) return;
    const own=message.staffId===state.user.id;
    const preferred=deleteScopePreference();
    const choice=(scope,label)=>'<button type="button" class="'+(scope==='everyone'?'danger-button':'secondary')+'" data-action="delete-message-mode" data-id="'+message.id+'" data-scope="'+scope+'">'+label+'</button>';
    messageActionDialog.innerHTML='<div class="message-delete-dialog"><div class="dialog-head"><h2>Удалить сообщение?</h2><button class="icon" type="button" data-action="close-message-dialog" aria-label="Закрыть">×</button></div><p>Удаление у себя скроет сообщение только в вашем чате.</p>'+
        '<label class="check"><input type="checkbox" name="rememberDelete" '+(preferred?'checked':'')+'> Запомнить мой выбор</label><div class="form-actions">'+
        (own?choice('everyone','Удалить у всех'):'')+choice('self','Удалить у себя')+'</div></div>';
    if(!messageActionDialog.open) messageActionDialog.showModal();
}
async function deleteMessage(id,scope,remember) {
    const msg=state.contextMessage;
    if(!msg) return;
    if(remember) { try { localStorage.setItem('lawan.chat.delete-scope',scope); } catch {} }
    else if(scope==='self') { try { localStorage.removeItem('lawan.chat.delete-scope'); } catch {} }
    const surface=document.querySelector('.task-discussion .compose[data-conversation="'+msg.conversationId+'"], .chat-layout .compose[data-conversation="'+msg.conversationId+'"]');
    await api('/conversations/'+msg.conversationId+'/messages/'+id,'DELETE',{scope});
    if(messageActionDialog.open) messageActionDialog.close();
    if(msg.isTask) await showTask(state.openTask);
    else await refreshMessageSurface(surface);
}
let pressStart=null,pressTimer=null,longPressShown=false,suppressMessageClickUntil=0;
document.addEventListener('contextmenu',event=>{
    const bubble=event.target.closest('.bubble[data-message-id]');
    if(!bubble) return;
    event.preventDefault();
    const selected=getSelection()?.toString().trim()||'';
    const range=getSelection()?.rangeCount?getSelection().getRangeAt(0):null;
    const selectionInside=selected&&range&&bubble.contains(range.commonAncestorContainer);
    openMessageMenu(bubble,event.clientX,event.clientY,selectionInside?selected.slice(0,1000):'');
});
document.addEventListener('dblclick',event=>{
    const bubble=event.target.closest('.bubble[data-message-id]');
    if(bubble) setReplyFromBubble(bubble);
});
document.addEventListener('pointerdown',event=>{
    const bubble=event.target.closest('.bubble[data-message-id]');
    if(!bubble||event.pointerType!=='touch') return;
    pressStart={bubble,x:event.clientX,y:event.clientY};longPressShown=false;
    clearTimeout(pressTimer);
    pressTimer=setTimeout(()=>{if(pressStart){longPressShown=true;suppressMessageClickUntil=Date.now()+700;openMessageMenu(bubble,event.clientX,event.clientY);}},520);
});
document.addEventListener('pointermove',event=>{
    if(!pressStart) return;
    if(Math.abs(event.clientY-pressStart.y)>16||Math.abs(event.clientX-pressStart.x)>18) clearTimeout(pressTimer);
});
document.addEventListener('pointerup',event=>{
    clearTimeout(pressTimer);
    if(!pressStart) return;
    const {bubble,x,y}=pressStart;
    const dx=event.clientX-x,dy=event.clientY-y;
    if(!longPressShown&&dx<-64&&Math.abs(dy)<48) { event.preventDefault(); setReplyFromBubble(bubble); }
    pressStart=null;
});
document.addEventListener('pointercancel',()=>{clearTimeout(pressTimer);pressStart=null;});

document.addEventListener('click',event=>{
    if(Date.now()<suppressMessageClickUntil&&event.target.closest('.bubble')) { event.preventDefault();event.stopImmediatePropagation();return; }
    if(event.target.closest('.message-context-menu')===null) closeMessageMenu();
    const aiButton=event.target.closest('[data-ai-widget-action]');
    if(aiButton) {
        if(aiButton.dataset.aiWidgetAction==='close') {state.aiWidgetOpen=false;syncAIWidget();}
        else void toggleAIWidget().catch(showError);
        return;
    }
    if(narrowNavigation.matches && event.target.closest('.sidebar a')) setRailCompact(true);
    const button=event.target.closest('[data-action]');
    if(!button) {
        const cell=event.target.closest('[data-calendar-date]');
        if(cell) void actions['pick-date'](cell.dataset.calendarDate).catch(showError);
        return;
    }
    if(button.dataset.action==='close') { state.replyTo=null;state.replyQuote='';state.replyName=''; }
    void Promise.resolve().then(()=>actions[button.dataset.action]?.(button.dataset.id,button)).catch(showError);
});
document.addEventListener('submit',event=>{
    const target=event.target;
    if(target.matches('.compose[data-edit-message]')) {
        event.preventDefault();
        const submit=target.querySelector('button[type="submit"]');
        submit.disabled=true;
        void (async()=>{
            try {
                await api('/conversations/'+target.dataset.conversation+'/messages/'+target.dataset.editMessage,'PATCH',{body:target.elements.body.value.trim()});
                state.editingMessage=null;
                await refreshMessageSurface(target);
            } catch(error) { showError(error); }
            finally { if(submit.isConnected) submit.disabled=false; }
        })();
        return;
    }
    if(target.matches('.message-edit')) {
        event.preventDefault();
        const bubble=target.closest('.bubble');
        void (async()=>{
            try {
                await api('/conversations/'+bubble.dataset.conversationId+'/messages/'+bubble.dataset.messageId,'PATCH',{body:target.elements.body.value});
                await refreshMessageSurface(target.closest('.task-discussion,.chat-layout')?.querySelector('.compose'));
            } catch(error) { showError(error); }
        })();
        return;
    }
    if(!target.matches('.compose')) return;
    event.preventDefault();
    const submit=target.querySelector('button[type="submit"]')||target.querySelector('button');
    submit.disabled=true;
    const isWidget=target.hasAttribute('data-ai-widget-compose');
    void (async()=>{
        try {
            const body=target.elements.body.value.trim();
            const files=target.elements.files?[...target.elements.files.files]:[];
            if(files.reduce((sum,file)=>sum+file.size,0)>10*1024*1024) throw new Error('Общий размер вложений не должен превышать 10 МБ.');
            if(!body&&!files.length) throw new Error('Напишите сообщение или прикрепите файл.');
            const attachments=await Promise.all(files.map(async file=>({name:file.name,type:file.type||'application/octet-stream',content:await fileContentWithLimit(file,10*1024*1024)})));
            await api('/conversations/'+target.dataset.conversation+'/messages','POST',{body,replyTo:isWidget?null:state.replyTo,replyQuote:isWidget?null:state.replyQuote,attachments});
            if(target.elements.files) target.elements.files.value='';
            state.replyTo=null;state.replyQuote='';state.replyName='';
            if(isWidget) {state.aiWidgetRows=await messages(Number(target.dataset.conversation));syncAIWidget();document.querySelector('.ai-widget input')?.focus();return;}
            if(target.hasAttribute('data-task-compose')) { await showTask(state.openTask); document.querySelector('.task-discussion .compose textarea[name="body"]')?.focus(); }
            else { await render(); document.querySelector('.chat-layout .compose textarea[name="body"]')?.focus(); }
        } catch(error) { showError(error); }
        finally { if(submit.isConnected) submit.disabled=false; }
    })();
});
document.addEventListener('keydown',event=>{
    if(event.target.matches('.compose textarea[name="body"]')&&event.key==='Enter'&&!event.shiftKey) {
        event.preventDefault();event.target.form.requestSubmit();
    }
});
document.addEventListener('input',event=>{
    if(event.target.matches('.compose textarea[name="body"]')) {
        event.target.style.height='auto';
        event.target.style.height=Math.min(event.target.scrollHeight,160)+'px';
    }
    if(event.target.matches('[data-task-fill]')) event.target.form.elements.calendarColor.value=event.target.value;
    if(event.target.id==='calendar-search') {
        planner.query=event.target.value;
        document.querySelector('#calendar-hits').innerHTML=searchCalendar(planner.query);
        return;
    }
    if(event.target.id!=='client-search') return;
    const query=event.target.value.trim().toLowerCase();
    document.querySelectorAll('.client-row').forEach(row=>row.hidden=!row.dataset.search.includes(query));
});
document.addEventListener('toggle',event=>{
    if(event.target.matches('.planner-side') && event.target.isConnected) planner.filtersOpen=event.target.open;
},true);
document.addEventListener('change',event=>{
    if(event.target.matches('.compose [name="files"]')) {
        const selected=[...event.target.files];
        const label=event.target.closest('.compose').querySelector('.attachment-selection');
        if(label) label.textContent=selected.length?selected.map(file=>file.name).join(', '):'';
        return;
    }
    if(event.target.matches('[data-avatar-upload]')) {
        const file=event.target.files?.[0];
        if(!file) return;
        void (async()=>{
            await api('/staff/me/avatar','PUT',{type:file.type,content:await fileContentWithLimit(file,2*1024*1024)});
            avatarRevision=Date.now();
            state.user=await api('/me');
            state.staff=await api('/staff');
            const fromContactCard=Boolean(event.target.closest('.contact-card'));
            await render();
            if(fromContactCard) await showStaffProfile(state.user.id);
        })().catch(showError);
        return;
    }
    if(event.target.matches('[data-cal-kind]')) {
        planner[event.target.dataset.calKind]=event.target.checked;
        void render().catch(showError);
        return;
    }
    if(event.target.id!=='board-filter') return;
    state.boardMatterId=Number(event.target.value);
    void render().catch(showError);
});
let draggingTask=false;
document.addEventListener('dragend',()=>{draggingTask=false;});
document.addEventListener('dragstart',event=>{
    const card=event.target.closest('[draggable=true][data-task]');
    if(card) {draggingTask=true;event.dataTransfer.setData('text/plain',card.dataset.task);}
});
document.addEventListener('dragover',event=>{if(event.target.closest('.lane')) event.preventDefault();});
document.addEventListener('drop',event=>{
    draggingTask=false;
    const lane=event.target.closest('.lane');
    if(!lane) return;
    event.preventDefault();
    const task=state.tasks.find(t=>t.id===Number(event.dataTransfer.getData('text/plain')));
    if(task&&task.status!==lane.dataset.status) void api('/tasks/'+task.id,'PATCH',{status:lane.dataset.status,version:task.version}).then(done).catch(showError);
});
window.addEventListener('hashchange',()=>{if(narrowNavigation.matches) setRailCompact(true);state.replyTo=null;state.replyQuote='';state.replyName='';void render().catch(showError);});
async function boot() {
    try {
        state.user=await api('/me');
        await refresh();
        await render();
    } catch(error) {
        if(error.status!==401) showError(error);
        login();
    }
}
let polling=false;
setInterval(async()=>{
    if(!state.user || document.hidden || polling) return;
    polling=true;
    try {
        {
            const notifications=await api('/notifications');
            if(JSON.stringify(notifications)!==JSON.stringify(state.notifications)) {
                state.notifications=notifications;
                if(nav()==='notifications' && !dialog.open) await render();
                else {
                    const count=notifications.filter(n=>!n.read_at).length;
                    const bell=app.querySelector('.bell');
                    if(bell) {bell.innerHTML=icon('notifications')+(count?'<span>'+count+'</span>':'');bell.setAttribute('aria-label','Уведомления'+(count?', непрочитанных: '+count:''));}
                    const link=app.querySelector('#app-navigation a[href="#notifications"]');
                    if(link) {let badge=link.querySelector('.nav-count');if(count&&!badge){badge=document.createElement('span');badge.className='nav-count';link.append(badge);}if(badge){badge.textContent=count||'';badge.hidden=!count;}link.setAttribute('aria-label','Уведомления'+(count?', непрочитанных: '+count:''));}
                }
            }
        }
        if(['tasks','calendar'].includes(nav()) && !dialog.open && !draggingTask && !state.aiWidgetOpen && !document.activeElement?.matches('input,textarea,select')) {
            const page=nav(), generation=renderGeneration;
            const [tasks,matters,staff]=await Promise.all([api('/tasks'),api('/matters'),api('/staff')]);
            if(nav()===page && generation===renderGeneration && !dialog.open && !draggingTask && !state.aiWidgetOpen && (JSON.stringify(tasks)!==JSON.stringify(state.tasks)||JSON.stringify(matters)!==JSON.stringify(state.matters)||JSON.stringify(staff)!==JSON.stringify(state.staff))) {
                state.tasks=tasks;state.matters=matters;state.taskMatters=matters;state.staff=staff;
                await render();
            }
        }
        const conversations=await api('/conversations');
        const unread=conversations.reduce((sum,row)=>sum+Number(row.unread||0),0);
        if(unread!==state.chatUnreadCount) {
            state.chatUnreadCount=unread;
            const link=app.querySelector('#app-navigation a[href="#chats"]');
            if(link) {
                let badge=link.querySelector('.nav-count');
                if(unread && !badge) {badge=document.createElement('span');badge.className='nav-count';link.append(badge);}
                if(badge) {badge.textContent=unread||'';badge.hidden=!unread;}
                link.setAttribute('aria-label','Чаты'+(unread?', непрочитанных сообщений: '+unread:''));
            }
        }
        const compose=document.querySelector('.ai-widget .ai-widget-panel:not([hidden]) .compose') ||
            document.querySelector('dialog[open] .compose') || app.querySelector('.compose');
        if(!compose||!compose.offsetParent) return;
        const id=compose.dataset.conversation;
        const rows=await messages(id);
        if(!compose.isConnected||!compose.offsetParent) return;
        const isWidget=compose.hasAttribute('data-ai-widget-compose');
        const signature=items=>items.map(row=>[row.id,row.body,row.edited_at||'',row.deleted_at||''].join(':')).join('|');
        const currentSignature=signature(rows);
        if((isWidget?signature(state.aiWidgetRows):state.chatLastMessage)===currentSignature) return;
        if(isWidget) {state.aiWidgetRows=rows;syncAIWidget();const list=document.querySelector('.ai-widget-messages');if(list) list.scrollTop=list.scrollHeight;return;}
        const container=compose.parentElement.querySelector('.messages');
        if(!container) return;
        const atEnd=container.scrollHeight-container.scrollTop-container.clientHeight<40;
        container.innerHTML=messageList(rows);
        state.chatLastMessage=currentSignature;
        if(atEnd) container.scrollTop=container.scrollHeight;
    } catch(error) { if(error.status===401) {state.user=null;login();} }
    finally {polling=false;}
},4000);
void boot();
