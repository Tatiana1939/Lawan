const { randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv } = require('node:crypto');
const { transaction } = require('./db');

const id = () => randomUUID().replace(/-/g,'');
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const googleApi = 'https://www.googleapis.com/calendar/v3';
const encode = encodeURIComponent;
const timed = value => value?.start?.dateTime && value?.end?.dateTime &&
    Number.isFinite(Date.parse(value.start.dateTime)) && Date.parse(value.end.dateTime)>Date.parse(value.start.dateTime);
const snapshot = row => row ? {
    title:row.title, startsAt:new Date(row.starts_at).toISOString(), endsAt:new Date(row.ends_at).toISOString()
} : null;
const fromRemote = row => row && timed(row) ? {
    title:row.summary || 'Событие Google Calendar',
    startsAt:new Date(row.start.dateTime).toISOString(),
    endsAt:new Date(row.end.dateTime).toISOString()
} : null;
const toRemote = (eventId, value) => ({
    id:eventId, summary:value.title, start:{ dateTime:value.startsAt }, end:{ dateTime:value.endsAt }
});
const equal = (a,b) => a===b || Boolean(a && b && a.title===b.title && a.startsAt===b.startsAt && a.endsAt===b.endsAt);

function createCalendarProvider(env=process.env) {
    const mode=env.LAWAN_CALENDAR || 'stub';
    if(mode==='off') return null;
    if(mode==='stub') return {
        mode,
        async access() {return null;},
        async get(db,conn,eventId) {
            const {rows:[row]}=await db.query('SELECT payload, revision FROM calendar_stub_event WHERE connection_id=$1 AND remote_id=$2',[conn.id,eventId]);
            return row ? {...row.payload,id:eventId,etag:String(row.revision)} : null;
        },
        async list(db,conn) {
            const {rows}=await db.query('SELECT remote_id,payload,revision FROM calendar_stub_event WHERE connection_id=$1',[conn.id]);
            return { items:rows.map(row=>({...row.payload,id:row.remote_id,etag:String(row.revision)})),cursor:null,full:true };
        },
        async write(db,conn,eventId,value) {
            if(!value) {
                await db.query('DELETE FROM calendar_stub_event WHERE connection_id=$1 AND remote_id=$2',[conn.id,eventId]);
                return null;
            }
            const {rows:[row]}=await db.query(`INSERT INTO calendar_stub_event(connection_id,remote_id,payload)
                VALUES($1,$2,$3) ON CONFLICT(connection_id,remote_id) DO UPDATE
                SET payload=EXCLUDED.payload,revision=calendar_stub_event.revision+1 RETURNING revision`,
            [conn.id,eventId,JSON.stringify(toRemote(eventId,value))]);
            return { ...toRemote(eventId,value), etag:String(row.revision) };
        }
    };
    if(mode!=='live') throw new Error('LAWAN_CALENDAR must be stub, live or off.');
    const {GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:secret,GOOGLE_REDIRECT_URI:redirect,LAWAN_TOKEN_KEY:keyHex}=env;
    if(!clientId || !secret || !redirect || !/^[a-f0-9]{64}$/i.test(keyHex || '')) {
        throw new Error('Google Calendar live requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI and LAWAN_TOKEN_KEY.');
    }
    const key=Buffer.from(keyHex,'hex');
    const seal=value=>{
        const iv=randomBytes(12);
        const cipher=createCipheriv('aes-256-gcm',key,iv);
        const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
        return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
    };
    const unseal=value=>{
        const data=Buffer.from(value,'base64');
        const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
        decipher.setAuthTag(data.subarray(12,28));
        return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8');
    };
    async function send(url,options={}) {
        const response=await fetch(url,{...options,signal:AbortSignal.timeout(15_000)});
        if(response.status===204) return null;
        if(!response.ok) {
            const error=new Error('Google Calendar: HTTP '+response.status);
            error.remoteStatus=response.status;
            throw error;
        }
        return response.json();
    }
    const exchange=args=>send(tokenEndpoint,{method:'POST',body:new URLSearchParams({client_id:clientId,client_secret:secret,...args})});
    const events=conn=>googleApi+'/calendars/'+encode(conn.remote_calendar_id)+'/events';
    const request=(url,access,method='GET',body,etag)=>send(url,{
        method,headers:{Authorization:'Bearer '+access,...(body?{'Content-Type':'application/json'}:{}),...(etag?{'If-Match':etag}:{})},
        body:body?JSON.stringify(body):undefined
    });
    return {
        mode,
        authorize(state,verifier) {
            const challenge=createHash('sha256').update(verifier).digest('base64url');
            return 'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({
                client_id:clientId,redirect_uri:redirect,response_type:'code',access_type:'offline',prompt:'consent',state,
                code_challenge:challenge,code_challenge_method:'S256',scope:'https://www.googleapis.com/auth/calendar.app.created'
            });
        },
        async connect(code,verifier) {
            const token=await exchange({grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier});
            if(!token.refresh_token) throw new Error('Google не вернул токен для фоновой синхронизации.');
            const calendar=await request(googleApi+'/calendars',token.access_token,'POST',{summary:'Lawan',timeZone:'Europe/Moscow'});
            return {refreshToken:seal(token.refresh_token),calendarId:calendar.id};
        },
        async access(conn) {
            const token=await exchange({grant_type:'refresh_token',refresh_token:unseal(conn.refresh_token)});
            return token.access_token;
        },
        async get(db,conn,eventId,access) {
            try { return await request(events(conn)+'/'+encode(eventId),access); }
            catch(error) { if([404,410].includes(error.remoteStatus)) return null; throw error; }
        },
        async list(db,conn,access) {
            async function read(syncToken) {
                const items=[];
                const params=new URLSearchParams({showDeleted:'true',maxResults:'250'});
                if(syncToken) params.set('syncToken',syncToken);
                let page;
                do {
                    page=await request(events(conn)+'?'+params,access);
                    items.push(...page.items);
                    if(page.nextPageToken) params.set('pageToken',page.nextPageToken);
                } while(page.nextPageToken);
                return {items,cursor:page.nextSyncToken,full:!syncToken};
            }
            try {return await read(conn.sync_token);}
            catch(error) {if(error.remoteStatus!==410 || !conn.sync_token) throw error;return read(null);}
        },
        async write(db,conn,eventId,value,remote,access) {
            const url=events(conn)+'/'+encode(eventId);
            if(!value && !remote) return null;
            if(!value) {
                try {return await request(url,access,'DELETE',undefined,remote.etag);}
                catch(error) {if([404,410].includes(error.remoteStatus)) return null;throw error;}
            }
            const {id:providerId,...body}=toRemote(eventId,value);
            if(remote) return request(url,access,'PATCH',body,remote.etag);
            return request(events(conn),access,'POST',{id:providerId,...body});
        }
    };
}

async function syncCalendar(pool,provider,connectionId,staffId,resolutions={}) {
    return transaction(pool,async db=>{
        const {rows:[conn]}=await db.query(`SELECT c.* FROM calendar_connection c JOIN matter m ON m.id=c.matter_id
            WHERE c.id=$1 AND c.staff_id=$2 AND EXISTS(SELECT 1 FROM staff s WHERE s.id=$2 AND s.role='admin') AND c.mode=$3 FOR UPDATE OF c`,
        [connectionId,staffId,provider.mode]);
        if(!conn) return null;
        const access=await provider.access(conn);
        const remotePage=await provider.list(db,conn,access);
        const remoteItems=new Map(remotePage.items.map(row=>[row.id,row]));
        const {rows:links}=await db.query('SELECT * FROM calendar_link WHERE connection_id=$1',[conn.id]);
        const mapped=new Set(links.map(link=>link.remote_id));
        const conflicts=[];
        for(const link of links) {
            const {rows:[localRow]}=await db.query('SELECT * FROM calendar_event WHERE id=$1 FOR UPDATE',[link.event_id]);
            const local=snapshot(localRow);
            const base=link.snapshot;
            let remote=remoteItems.get(link.remote_id);
            if(!remote && !remotePage.full) {
                if(equal(local,base) && !link.conflict) continue;
                remote=await provider.get(db,conn,link.remote_id,access);
            }
            const remoteValue=remote?.status==='cancelled'?null:fromRemote(remote);
            const unsupported=remote && !remoteValue && remote.status!=='cancelled';
            const changedLocally=!equal(local,base);
            const changedRemotely=!equal(remoteValue,base);
            const choice=Object.hasOwn(resolutions,link.remote_id)?resolutions[link.remote_id]:null;
            let merged=null;
            if(base && local && remoteValue && changedLocally && changedRemotely) {
                const fields=Object.keys(base);
                const overlap=fields.some(key=>local[key]!==base[key] && remoteValue[key]!==base[key] && local[key]!==remoteValue[key]);
                const candidate=Object.fromEntries(fields.map(key=>[key,local[key]!==base[key]?local[key]:remoteValue[key]]));
                if(!overlap && Date.parse(candidate.endsAt)>Date.parse(candidate.startsAt)) merged=candidate;
            }
            if(unsupported || (!choice && !merged && changedLocally && changedRemotely && !equal(local,remoteValue))) {
                await db.query('UPDATE calendar_link SET conflict=true WHERE connection_id=$1 AND remote_id=$2',[conn.id,link.remote_id]);
                conflicts.push({ id:link.remote_id,local,remote:remoteValue,unsupported:Boolean(unsupported) });
                continue;
            }
            const next=choice==='local' ? local : choice==='remote' ? remoteValue : merged || (changedLocally ? local : remoteValue);
            let remoteId=link.remote_id;
            if(next && !remoteValue && base) remoteId=id();
            if(!equal(next,remoteValue)) {
                await provider.write(db,conn,remoteId,next,remote?.status==='cancelled'?null:remote,access);
            }
            if(!next) {
                if(localRow) await db.query('DELETE FROM calendar_event WHERE id=$1',[localRow.id]);
                await db.query('DELETE FROM calendar_link WHERE connection_id=$1 AND remote_id=$2',[conn.id,link.remote_id]);
                continue;
            }
            let eventId=localRow?.id;
            if(!localRow) {
                const {rows:[row]}=await db.query('INSERT INTO calendar_event(matter_id,title,starts_at,ends_at) VALUES($1,$2,$3,$4) RETURNING id',
                    [conn.matter_id,next.title,next.startsAt,next.endsAt]);
                eventId=row.id;
            } else if(!equal(next,local)) {
                await db.query('UPDATE calendar_event SET title=$2,starts_at=$3,ends_at=$4 WHERE id=$1',[eventId,next.title,next.startsAt,next.endsAt]);
            }
            await db.query('UPDATE calendar_link SET snapshot=$3,event_id=$4,conflict=false,remote_id=$5 WHERE connection_id=$1 AND remote_id=$2',
                [conn.id,link.remote_id,JSON.stringify(next),eventId,remoteId]);
        }
        for(const remote of remoteItems.values()) {
            const value=remote.status!=='cancelled' && fromRemote(remote);
            if(mapped.has(remote.id) || !value) continue;
            const {rows:[event]}=await db.query('INSERT INTO calendar_event(matter_id,title,starts_at,ends_at) VALUES($1,$2,$3,$4) RETURNING id',
                [conn.matter_id,value.title,value.startsAt,value.endsAt]);
            await db.query('INSERT INTO calendar_link(connection_id,remote_id,event_id,snapshot) VALUES($1,$2,$3,$4)',
                [conn.id,remote.id,event.id,JSON.stringify(value)]);
        }
        await db.query('UPDATE calendar_connection SET sync_token=$2,synced_at=now() WHERE id=$1',[conn.id,remotePage.cursor]);
        return {conflicts};
    });
}

module.exports={createCalendarProvider,syncCalendar,calendarRemoteId:id};
