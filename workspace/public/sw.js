self.addEventListener('push',event=>{
    if(!event.data) return;
    const {title,body}=event.data.json();
    event.waitUntil(self.registration.showNotification(title,{body,tag:'lawan'}));
});
self.addEventListener('notificationclick',event=>{
    event.notification.close();
    event.waitUntil(self.clients.openWindow('/#notifications'));
});
