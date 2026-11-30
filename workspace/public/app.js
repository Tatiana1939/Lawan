const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const notice = document.querySelector('#notice');
const labels = { tasks:'Задачи', calendar:'Календарь', clients:'Клиенты', documents:'Документы',
    chats:'Чаты', notifications:'Уведомления', settings:'Настройки' };
const roles = { admin:'Администратор', lead:'Руководитель', lawyer:'Юрист', assistant:'Ассистент' };
const lanes = { todo:'К выполнению', doing:'В работе', done:'Готово' };
const marks = { tasks:'▤',calendar:'▦',clients:'◫',documents:'▱',chats:'◉',notifications:'◌',settings:'⚙' };
const state = { user:null, tasks:[], clients:[], matters:[], staff:[], notifications:[], view:'board',
    period:'month', day:new Date(), clientId:null, matterId:null, chatId:null, chatKind:'all', taskTab:'all',
    aiWidgetOpen:false, aiConversationId:null, aiWidgetRows:[] };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
// Рендерим только ограниченный безопасный Markdown после HTML-экранирования.
const formatMessage = value => esc(value).replace(/\*\*(.+?)\*\*/gs,'<strong>$1</strong>');
const iso = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const dateLabel = value => value ? new Date(String(value).length===10 ? value+'T12:00:00' : value).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}) : '';
const localTime = value => new Date(value).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
const initials = value => value.split(' ').slice(0,2).map(part=>part[0]).join('');
const manage = matter => state.user.role==='admin' || (state.user.role==='lead' && matter?.lead_id===state.user.id);
const mayOpen = () => ['admin','lead'].includes(state.user.role);
const nav = () => location.hash.slice(1).split('/')[0] || 'tasks';
const options = (rows, label, selected) => rows.map(row=>'<option value="'+row.id+'" '+(Number(selected)===row.id?'selected':'')+'>'+esc(label(row))+'</option>').join('');
const btn = (text, action, primary=false, id='') => '<button type="button" class="'+(primary?'primary':'secondary')+'" data-action="'+action+'" data-id="'+id+'">'+text+'</button>';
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
    const [tasks,clients,matters,staff,notifications]=await Promise.all(['/tasks','/clients','/matters','/staff','/notifications'].map(path=>api(path)));
    Object.assign(state,{tasks,clients,matters,staff,notifications});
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
const input = (label,name,type='text',value='',required=true) => '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+'></label>';
const select = (label,name,items) => '<label>'+label+'<select name="'+name+'" required>'+items+'</select></label>';
const textarea = (label,name) => '<label>'+label+'<textarea name="'+name+'" rows="3"></textarea></label>';
function section(kicker,title,description,action='') {
    return '<section class="page-head"><div><p class="kicker">'+kicker+'</p><h1>'+title+'</h1><p>'+description+'</p></div>'+action+'</section>';
}
function shell(content) {
    const page=nav();
    const count=state.notifications.filter(row=>!row.read_at).length;
    const link=name=>'<a class="'+(page===name?'selected':'')+'" href="#'+name+'"><span class="nav-icon" aria-hidden="true">'+marks[name]+'</span>'+labels[name]+
        (name==='notifications'&&count?'<span class="nav-count">'+count+'</span>':'')+'</a>';
    app.innerHTML='<div class="layout"><aside class="sidebar"><a class="brand" href="#tasks"><span class="logo">L</span><span>Lawan<small>Рабочее пространство</small></span></a>'+
        '<nav aria-label="Основная навигация"><p>РАБОТА</p>'+['tasks','calendar','clients','documents'].map(link).join('')+
        '<p>ПРОДУКТЫ</p>'+link('chats')+'<p>УПРАВЛЕНИЕ</p>'+link('notifications')+link('settings')+'</nav>'+
        '<div class="profile"><span class="avatar">'+esc(initials(state.user.name))+'</span><div><strong>'+esc(state.user.name)+'</strong><small>'+roles[state.user.role]+'</small></div><button type="button" aria-label="Выйти" title="Выйти" class="icon" data-action="logout">↪</button></div></aside>'+
        '<div class="stage"><header class="top"><span>Рабочее пространство <b>/</b> <strong>'+labels[page]+'</strong></span><a class="bell" href="#notifications" aria-label="Уведомления">'+(count?'<span>'+count+'</span>':'')+'♧</a></header>'+
        '<main>'+content+'</main></div></div>';
}
function login() {
    document.querySelector('.ai-widget')?.remove();
    app.innerHTML='<main class="login"><form><div class="brand"><span class="logo">L</span>Lawan</div><h1>Рабочее пространство</h1><p>Войдите, чтобы открыть дела и задачи команды.</p>'+
        input('Почта','email','email')+input('Пароль','password','password')+'<button class="primary">Войти</button></form></main>';
    app.querySelector('form').onsubmit=async event=>{
        event.preventDefault();
        try {
            await api('/sessions','POST',Object.fromEntries(new FormData(event.target)));
            state.user=await api('/me');
            await refresh();
            await render();
        } catch(error) {showError(error);}
    };
}
function taskCard(task) {
    const overdue=task.due_on && task.due_on<iso(new Date()) && task.status!=='done';
    return '<article class="task-card" draggable="'+(manage(task)||task.owner_id===state.user.id)+'" data-task="'+task.id+'">'+
        '<div class="card-meta"><span>'+esc(task.client_name)+'</span>'+(task.priority==='high'?'<span class="priority">Высокий</span>':'')+'</div>'+
        '<button class="task-title" data-action="task" data-id="'+task.id+'">'+esc(task.title)+'</button><p>'+esc(task.matter_title)+'</p>'+
        '<footer><span class="'+(overdue?'overdue':'')+'">'+(task.due_on?'▦ '+dateLabel(task.due_on):'Без срока')+'</span>'+
        '<span class="avatar mini" title="'+esc(task.owner_name)+'">'+esc(initials(task.owner_name))+'</span></footer></article>';
}
function taskPage() {
    const mine=state.tasks.filter(t=>t.owner_id===state.user.id);
    const all=(state.taskTab==='mine'?mine:state.tasks).filter(t=>!state.boardMatterId||t.matter_id===state.boardMatterId);
    const overdue=all.filter(t=>t.due_on&&t.due_on<iso(new Date())&&t.status!=='done').length;
    const stats=Object.entries({'Открытые задачи':all.filter(t=>t.status!=='done').length,'В работе':all.filter(t=>t.status==='doing').length,
        'Просрочено':overdue,'Завершено':all.filter(t=>t.status==='done').length});
    return section('ПЛАНИРОВАНИЕ','Задачи','Контролируйте сроки и распределяйте работу по делам.',btn('+ Новая задача','new-task',true))+
        '<div class="stats">'+stats.map(([name,count],i)=>'<div><span>'+name+'</span><strong class="'+(i===2&&count?'overdue':'')+'">'+count+'</strong></div>').join('')+'</div>'+
        '<div class="toolbar"><div class="segments">'+btn('Все задачи','all')+btn('Мои задачи','mine')+'<select id="board-filter" aria-label="Доска по делу"><option value="0">Все дела</option>'+options(state.matters,m=>m.title,state.boardMatterId)+'</select></div><div class="segments">'+
        btn('Доска','board')+btn('Гант','gantt')+'<a class="secondary" href="#calendar'+(state.boardMatterId?'/'+state.boardMatterId:'')+'">Календарь</a></div></div>'+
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
async function calendarPage() {
    const events=await api('/events');
    state.events=events;
    const filter=Number(location.hash.split('/')[1])||null;
    const d=state.day, year=d.getFullYear(), month=d.getMonth();
    const first=state.period==='month'?new Date(year,month,1):new Date(year,month,d.getDate());
    first.setDate(first.getDate()-(first.getDay()+6)%7);
    const last=new Date(year,month+1,0);
    const count=state.period==='month'?Math.ceil(((new Date(year,month,1).getDay()+6)%7+last.getDate())/7)*7:7;
    return section('ПЛАНИРОВАНИЕ','Календарь',filter?esc(state.matters.find(m=>m.id===filter)?.title||'События и сроки по делу.'):'События и сроки по делам.',btn('+ Событие','new-event',true))+
        '<div class="toolbar"><div class="segments">'+btn('‹','previous')+btn('Сегодня','today')+btn('›','next')+'<strong>'+d.toLocaleDateString('ru-RU',{month:'long',year:'numeric'})+'</strong></div><div class="segments">'+
        btn('Месяц','month')+btn('Неделя','week')+'</div></div><div class="calendar '+state.period+'">'+
        ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day=>'<div class="weekday">'+day+'</div>').join('')+
        Array.from({length:count},(_,i)=>{
            const day=new Date(first); day.setDate(first.getDate()+i);
            const key=iso(day);
            const tasks=state.tasks.filter(t=>t.due_on===key&&(!filter||t.matter_id===filter));
            return '<div class="day '+(day.getMonth()!==month?'outside ':'')+(key===iso(new Date())?'today':'')+'"><strong>'+day.getDate()+'</strong>'+
                events.filter(e=>iso(new Date(e.starts_at))===key&&(!filter||e.matter_id===filter)).map(e=>btn(esc(localTime(e.starts_at)+' '+e.title),'event',false,e.id)).join('')+
                tasks.map(t=>btn(esc(t.title),'task',false,t.id)).join('')+'</div>';
        }).join('')+'</div>';
}
function clientsPage() {
    const client=state.clients.find(c=>c.id===state.clientId);
    if(!client) {
        return section('РЕЕСТР','Клиенты','Организации и частные клиенты юридической команды.',mayOpen()?btn('+ Клиент','new-client',true):'')+
            '<div class="table"><div class="filter"><input id="client-search" placeholder="Поиск по имени или группе" aria-label="Поиск клиентов"></div>'+
            (state.clients.length?state.clients.map(c=>'<div class="row client-row" data-search="'+esc((c.name+' '+c.category).toLowerCase())+'">'+
            '<div><button class="task-title" data-action="client" data-id="'+c.id+'">'+esc(c.name)+'</button><small>'+esc(c.contact)+'</small></div><span>'+esc(c.category||'Без группы')+'</span></div>').join(''):empty('Клиентов пока нет.'))+'</div>';
    }
    return btn('Все клиенты','clients')+section('КЛИЕНТ',esc(client.name),esc([client.category,client.contact].filter(Boolean).join(' · ')),
        mayOpen()?btn('+ Дело','new-matter',true):'')+
        '<div class="table"><div class="filter"><strong>Дела клиента</strong></div>'+state.matters.filter(m=>m.client_id===client.id).map(m=>'<div class="row"><button class="task-title" data-action="matter" data-id="'+m.id+'">'+esc(m.title)+'</button><span>'+esc(m.lead_name)+'</span></div>').join('')+'</div>';
}
async function matterPage() {
    const m=state.matters.find(row=>row.id===state.matterId);
    if(!m) return clientsPage();
    const [artifacts,team,documents]=await Promise.all([api('/matters/'+m.id+'/ai'),api('/matters/'+m.id+'/team'),api('/documents')]);
    return btn('К клиенту','client',false,m.client_id)+section('ДЕЛО',esc(m.title),esc(m.client_name+' · '+m.lead_name),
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
    return section('БИБЛИОТЕКА','Документы','Файлы по клиентам, делам и задачам.',btn('+ Загрузить','upload',true))+
        '<div class="toolbar"><div class="segments">'+btn('Все файлы','folder-filter',false,0)+folders.map(f=>btn(esc(f.name),'folder-filter',false,f.id)).join('')+'</div>'+'<div class="segments">'+(canMirror?btn(current.drive_enabled?'Отключить Drive':'Включить Drive','folder-drive',false,current.id):'')+btn('+ Папка','new-folder')+'</div></div>'+
        '<div class="table">'+(docs.filter(d=>!folder||d.folder_id===folder).map(d=>'<div class="row"><div><a href="/api/v1/documents/'+d.id+'/content">'+esc(d.name)+'</a><small>'+esc(d.matter_title)+'</small></div><span>'+Math.ceil(d.size/1024)+' КБ</span>'+btn('Версии и связи','document-detail',false,d.id)+'</div>').join('')||empty('В этой папке пока нет документов.'))+'</div>';
}
async function messages(id) {
    const rows=await api('/conversations/'+id+'/messages');
    if(rows.length) await api('/conversations/'+id+'/read','PUT',{messageId:rows.at(-1).id});
    return rows;
}
function messageList(rows) {
    const byId=new Map(rows.map(row=>[row.id,row]));
    return rows.map(m=>'<div class="bubble '+(m.staff_id===state.user.id?'own':'')+'"><strong>'+esc(m.name||'ИИ-помощник')+'</strong>'+
        (m.reply_to?'<small>Ответ · '+formatMessage(byId.get(m.reply_to)?.body?.slice(0,100)||('сообщение '+m.reply_to))+'</small>':'')+'<p>'+formatMessage(m.body)+'</p><small>'+localTime(m.sent_at)+'</small>'+
        btn('Ответить','reply',false,m.id)+'</div>').join('')||empty('Начните обсуждение.');
}
function compose(id, inTask) {
    state.chatLastMessage=null;
    return '<form class="compose" data-conversation="'+id+'" '+(inTask?'data-task-compose':'')+'><input name="body" maxlength="4000" required placeholder="Написать сообщение" aria-label="Текст сообщения"><button class="primary">Отправить</button></form>';
}
async function chatsPage() {
    const rows=await api('/conversations');
    const chat=rows.find(c=>c.id===state.chatId);
    const history=chat?await messages(chat.id):[];
    const title=c=>c.kind==='direct' ? directName(c) : c.title;
    return section('ПРОДУКТЫ','Чаты','Личные и групповые обсуждения команды.',btn('+ Новый чат','new-chat',true))+
        '<div class="chat-layout table"><aside><div class="segments">'+btn('Все','chat-filter',false,'all')+btn('Личные','chat-filter',false,'direct')+btn('Группы','chat-filter',false,'group')+'</div>'+
        (state.user.integrations.ai!=='off'?btn('ИИ-помощник','assistant'):'')+
        rows.filter(c=>state.chatKind==='all'||c.kind===state.chatKind).map(c=>'<button class="conversation" data-action="chat" data-id="'+c.id+'">'+esc(title(c))+(c.unread?' <b>'+c.unread+'</b>':'')+'</button>').join('')+
        '</aside><section>'+(chat?'<h2>'+esc(title(chat))+'</h2><div class="messages">'+messageList(history)+'</div>'+compose(chat.id,false):empty('Выберите или создайте чат.'))+'</section></div>';
}
function directName(c) {
    const peer=c.direct_key.split(':').map(Number).find(id=>id!==state.user.id);
    return state.staff.find(s=>s.id===peer)?.name||c.title;
}
function notificationsPage() {
    const kinds={assigned:'Вам назначена задача',due:'Приближается срок',overdue:'Задача просрочена'};
    return section('УВЕДОМЛЕНИЯ','Входящие','Назначения, сроки и эскалации по задачам.')+'<div class="table">'+
        (state.notifications.map(n=>'<div class="row"><div><strong>'+kinds[n.kind]+'</strong><small>'+esc(n.title)+'</small></div><div class="segments">'+
        btn('Открыть','task',false,n.task_id)+(n.read_at?'':btn('Прочитано','read',false,n.id))+'</div></div>').join('')||empty('Нет уведомлений.'))+'</div>';
}
async function settingsPage() {
    const [connections,prefs]=await Promise.all([api('/calendar/connections'),api('/notification-preferences')]);
    state.connections=connections;
    state.prefs=prefs;
    const leadMatters=state.matters.filter(m=>m.lead_id===state.user.id && !connections.some(c=>c.matter_id===m.id));
    const calendarControls=state.user.integrations.calendar==='off'?'':
        '<section class="table panel calendar-settings"><h2>Синхронизация календаря</h2>'+
        (leadMatters.length?btn('Подключить дело','connect-calendar',true):'')+
        (connections.map(c=>'<div class="row"><div><strong>'+esc(c.title)+'</strong><small>'+
        (c.synced_at?'Последняя синхронизация '+dateLabel(c.synced_at)+' '+localTime(c.synced_at):'Ожидает синхронизации')+'</small></div>'+
        '<div class="segments">'+btn('Синхронизировать','sync-calendar',false,c.id)+
        (c.mode==='stub'?btn('Тестовый календарь','stub-calendar',false,c.id):'')+btn('Отключить','disconnect-calendar',false,c.id)+'</div></div>').join('')||
        empty('Подключений пока нет.'))+'</section>';
    const names={calendar:'Google Calendar',drive:'Google Drive',ai:'ИИ-помощник',email:'Электронная почта',push:'Push'};
    return section('УПРАВЛЕНИЕ','Настройки','Учётная запись и локальные интеграции.')+
        '<div class="table"><div class="row"><strong>'+esc(state.user.name)+'</strong><span>'+roles[state.user.role]+'</span></div>'+
        Object.entries(state.user.integrations).map(([key,value])=>'<div class="row"><span>'+names[key]+'</span><span class="chip">'+(value==='stub'?'Локальный режим':value==='live'?'Внешний сервис':'Отключено')+'</span></div>').join('')+'</div>'+calendarControls+
        '<section class="table panel calendar-settings"><h2>Каналы уведомлений</h2>'+
        '<div class="row"><span>Email · '+(prefs.email?'Включено':'Выключено')+'</span><span>Push · '+(prefs.push?'Включено':'Выключено')+'</span>'+btn('Изменить','notification-prefs')+'</div></section>'+
        (state.user.role==='admin'?'<section class="table panel calendar-settings"><h2>Сотрудники</h2>'+btn('+ Сотрудник','new-staff',true)+
        state.staff.map(s=>'<div class="row"><strong>'+esc(s.name)+'</strong><span>'+roles[s.role]+'</span></div>').join('')+'</section>':'');
}
async function render() {
    if(!state.user) {login();return;}
    const pages={tasks:taskPage,calendar:calendarPage,clients:()=>state.matterId?matterPage():clientsPage(),
        documents:documentsPage,chats:chatsPage,notifications:notificationsPage,settings:settingsPage};
    if(!pages[nav()]) {location.hash='tasks';return;}
    shell(await pages[nav()]());
    syncAIWidget();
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
        '<header><div><strong>ИИ-помощник</strong><small>История сохраняется в чатах Lawan</small></div><button type="button" data-ai-widget-action="close" aria-label="Свернуть чат">×</button></header>'+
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
    const [team,c,activity,docs,dependencies]=await Promise.all([api('/matters/'+t.matter_id+'/team'),api('/tasks/'+id+'/conversation','POST'),
        api('/tasks/'+id+'/activity'),api('/documents'),api('/tasks/'+id+'/dependencies')]);
    state.openTask=id;
    const history=await messages(c.id);
    const teamChoices=options(team,s=>s.name,t.owner_id);
    const status=Object.entries(lanes).map(([value,text])=>'<option value="'+value+'" '+(t.status===value?'selected':'')+'>'+text+'</option>').join('');
    form(t.title,'<p class="muted">'+esc(t.client_name+' · '+t.matter_title)+'</p>'+
        (editable?select('Статус','status',status)+input('Срок','dueOn','date',t.due_on,false)+(manage(t)?select('Исполнитель','ownerId',teamChoices)+'<div class="segments">'+btn('Подобрать юриста','suggest',false,t.matter_id)+btn('Автоназначение','auto-assign',false,t.id)+'</div>':''):''),
        async values=>{if(editable) await api('/tasks/'+id,'PATCH',{...values,version:t.version});await done();},editable?'Сохранить':'Закрыть');
    const dependenciesPanel='<h2>Зависимости</h2>'+dependencies.map(row=>'<div class="row">'+btn(esc(row.title),'task',false,row.id)+
        (editable?btn('Убрать','remove-dependency',false,row.id):'')+'</div>').join('')+
        (editable?btn('+ Зависимость','dependency',false,id):'');
    dialog.insertAdjacentHTML('beforeend','<section class="task-discussion">'+dependenciesPanel+'<h2>Обсуждение</h2><div class="messages">'+messageList(history)+'</div>'+compose(c.id,true)+
        '<h2>Документы</h2>'+docs.filter(d=>d.task_ids.includes(id)).map(d=>'<p><a href="/api/v1/documents/'+d.id+'/content">'+esc(d.name)+'</a></p>').join('')+
        '<h2>История</h2>'+activity.map(a=>'<p>'+esc(a.name)+' · '+dateLabel(a.created_at)+' · '+esc(lanes[a.snapshot.status])+'</p>').join('')+'</section>');
}
const actions={
    close:()=>dialog.close(),
    logout:async()=>{await api('/sessions/current','DELETE');location.reload();},
    all:()=>{state.taskTab='all';return render();},
    mine:()=>{state.taskTab='mine';return render();},
    board:()=>{state.view='board';return render();},
    gantt:()=>{state.view='gantt';return render();},
    month:()=>{state.period='month';return render();},
    week:()=>{state.period='week';return render();},
    today:()=>{state.day=new Date();return render();},
    previous:()=>shift(-1),
    next:()=>shift(1),
    task:id=>showTask(Number(id)),
    'new-task':()=>{
        requireMatters();
        form('Новая задача',input('Название','title')+select('Дело','matterId',options(state.matters,m=>m.title,state.boardMatterId||state.matterId))+
            input('Начало','startsOn','date','',false)+input('Срок','dueOn','date','',false)+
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
        const candidates=state.matters.filter(m=>m.lead_id===state.user.id&&!state.connections.some(c=>c.matter_id===m.id));
        form('Подключить календарь',select('Дело','matterId',options(candidates,m=>m.title)),async values=>{
            const result=await api('/calendar/connections','POST',values);
            if(result.url) {location.assign(result.url);return;}
            await done();
        },'Подключить');
    },
    'disconnect-calendar':id=>form('Отключить календарь','<p>События в Lawan сохранятся.</p>',async()=>{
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
    'new-matter':()=>form('Новое дело',input('Название','title')+textarea('Описание','description')+
        (state.user.role==='admin'?select('Руководитель','leadId',options(state.staff.filter(s=>s.role==='lead'),s=>s.name)):''),
        async values=>{const m=await api('/matters','POST',{...values,clientId:state.clientId});state.matterId=m.id;await done();},'Открыть дело'),
    team:id=>form('Добавить участника',select('Сотрудник','staffId',options(state.staff,s=>s.name)),async values=>{
        await api('/matters/'+id+'/team/'+values.staffId,'PUT');
        await done();
    }),
    suggest:async id=>{
        const team=await api('/matters/'+id+'/team');
        const title=(state.matters.find(m=>m.id===Number(id))?.description||'').toLowerCase();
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
    'chat-filter':id=>{state.chatKind=id;return render();},
    chat:id=>{state.chatId=Number(id);state.replyTo=null;return render();},
    'new-chat':()=>{
        const staff=state.staff.filter(s=>s.id!==state.user.id);
        form('Новый чат',select('Тип','kind','<option value="direct">Личный</option><option value="group">Групповой</option>')+
            input('Название группы','title','text','',false)+'<label>Участники<select name="members" multiple required>'+options(staff,s=>s.name)+'</select></label>',
            async (values,node)=>{const result=await api('/conversations','POST',{...values,members:new FormData(node).getAll('members')});state.chatId=result.id;await done();},'Создать');
    },
    assistant:async()=>{const row=await api('/conversations','POST',{kind:'assistant'});state.chatId=row.id;state.chatKind='all';await render();},
    reply:(id,node)=>{
        state.replyTo=id;
        const form=node.closest('.task-discussion,.chat-layout').querySelector('.compose');
        form.elements.body.placeholder='Ответ на сообщение '+id;
        form.elements.body.focus();
    },
    read:async id=>{await api('/notifications/'+id,'PATCH',{});await done();}
};
function shift(amount) {
    const d=state.day;
    state.day=state.period==='week'?new Date(d.getFullYear(),d.getMonth(),d.getDate()+amount*7):new Date(d.getFullYear(),d.getMonth()+amount,1);
    return render();
}
function localDateTime(value) {
    if(!value) return '';
    const date=new Date(value);
    return iso(date)+'T'+String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
}
function eventForm(event) {
    const editable=!event||event.created_by===state.user.id||manage(state.matters.find(m=>m.id===event.matter_id));
    const fields=(event?'':select('Дело','matterId',options(state.matters,m=>m.title)))+input('Название','title','text',event?.title||'')+
        input('Начало','startsAt','datetime-local',localDateTime(event?.starts_at))+input('Окончание','endsAt','datetime-local',localDateTime(event?.ends_at))+
        (event&&editable?'<div class="segments">'+btn('Удалить событие','delete-event',false,event.id)+(state.user.integrations.calendar!=='off'&&state.matters.find(m=>m.id===event.matter_id)?.lead_id===state.user.id?btn('Синхронизировать с календарём','export-event',false,event.id):'')+'</div>':'');
    form(event?'Событие':'Новое событие',fields,async values=>{
        if(editable) await api('/events'+(event?'/'+event.id:''),event?'PATCH':'POST',{...values,startsAt:new Date(values.startsAt).toISOString(),endsAt:new Date(values.endsAt).toISOString()});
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
    form('Конфликт календаря','<p>Lawan · '+describe(conflict.local)+'</p><p>Внешний календарь · '+describe(conflict.remote)+'</p>'+
        select('Выберите версию','choice','<option value="local">Оставить Lawan</option><option value="remote">Оставить внешний календарь</option>'),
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
    if(file.size>5*1024*1024) throw new Error('Выберите файл до 5 МБ.');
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

document.addEventListener('click',event=>{
    const aiButton=event.target.closest('[data-ai-widget-action]');
    if(aiButton) {
        if(aiButton.dataset.aiWidgetAction==='close') {state.aiWidgetOpen=false;syncAIWidget();}
        else void toggleAIWidget().catch(showError);
        return;
    }
    const button=event.target.closest('[data-action]');
    if(!button) return;
    if(button.dataset.action==='close') state.replyTo=null;
    void Promise.resolve().then(()=>actions[button.dataset.action]?.(button.dataset.id,button)).catch(showError);
});
document.addEventListener('submit',event=>{
    const target=event.target;
    if(!target.matches('.compose')) return;
    event.preventDefault();
    const submit=target.querySelector('button');
    submit.disabled=true;
    const isWidget=target.hasAttribute('data-ai-widget-compose');
    const body=target.elements.body.value;
    void api('/conversations/'+target.dataset.conversation+'/messages','POST',{body,replyTo:isWidget?null:state.replyTo})
        .then(async()=>{
            state.replyTo=null;
            if(isWidget) {state.aiWidgetRows=await messages(Number(target.dataset.conversation));syncAIWidget();document.querySelector('.ai-widget input')?.focus();return;}
            return target.hasAttribute('data-task-compose')?showTask(state.openTask):render();
        })
        .catch(showError).finally(()=>submit.disabled=false);
});
document.addEventListener('input',event=>{
    if(event.target.id!=='client-search') return;
    const query=event.target.value.trim().toLowerCase();
    document.querySelectorAll('.client-row').forEach(row=>row.hidden=!row.dataset.search.includes(query));
});
document.addEventListener('change',event=>{
    if(event.target.id!=='board-filter') return;
    state.boardMatterId=Number(event.target.value);
    void render().catch(showError);
});
document.addEventListener('dragstart',event=>{
    const card=event.target.closest('[draggable=true][data-task]');
    if(card) event.dataTransfer.setData('text/plain',card.dataset.task);
});
document.addEventListener('dragover',event=>{if(event.target.closest('.lane')) event.preventDefault();});
document.addEventListener('drop',event=>{
    const lane=event.target.closest('.lane');
    if(!lane) return;
    event.preventDefault();
    const task=state.tasks.find(t=>t.id===Number(event.dataTransfer.getData('text/plain')));
    if(task&&task.status!==lane.dataset.status) void api('/tasks/'+task.id,'PATCH',{status:lane.dataset.status,version:task.version}).then(done).catch(showError);
});
window.addEventListener('hashchange',()=>{state.replyTo=null;void render().catch(showError);});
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
        const compose=document.querySelector('.ai-widget .ai-widget-panel:not([hidden]) .compose') ||
            document.querySelector('dialog[open] .compose') || app.querySelector('.compose');
        if(!compose||!compose.offsetParent) return;
        const id=compose.dataset.conversation;
        const rows=await messages(id);
        if(!compose.isConnected||!compose.offsetParent) return;
        const last=rows.at(-1)?.id ?? '';
        const isWidget=compose.hasAttribute('data-ai-widget-compose');
        if((isWidget?state.aiWidgetRows.at(-1)?.id:state.chatLastMessage)===last) return;
        if(isWidget) {state.aiWidgetRows=rows;syncAIWidget();const list=document.querySelector('.ai-widget-messages');if(list) list.scrollTop=list.scrollHeight;return;}
        const container=compose.parentElement.querySelector('.messages');
        if(!container) return;
        const atEnd=container.scrollHeight-container.scrollTop-container.clientHeight<40;
        container.innerHTML=messageList(rows);
        state.chatLastMessage=last;
        if(atEnd) container.scrollTop=container.scrollHeight;
    } catch(error) { if(error.status===401) {state.user=null;login();} }
    finally {polling=false;}
},4000);
void boot();
