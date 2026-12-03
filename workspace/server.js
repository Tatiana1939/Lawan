const express = require('express');
const { join } = require('node:path');

// Подхватываем настройки проекта, сохраняя переменные, переданные оболочкой.
const envFile = join(__dirname, '..', '.env');
try {
    const { readFileSync } = require('node:fs');
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
        if (match && !(match[1] in process.env)) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
} catch (error) {
    if (error.code !== 'ENOENT') throw error;
}
const { Pool, bootstrap } = require('./db');
const { createApi } = require('./api');
const { createAdapters, scanDeadlines, syncConnectedCalendars } = require('./integrations');

async function start() {
    if (!process.env.DATABASE_URL) throw new Error('Задайте DATABASE_URL для подключения к PostgreSQL.');
    const publicUrl = process.env.LAWAN_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
    const publicOrigin = publicUrl ? new URL(publicUrl).origin : undefined;
    if (publicOrigin && !/^https?:\/\//.test(publicOrigin)) {
        throw new Error('LAWAN_PUBLIC_URL должен быть HTTP(S)-адресом сайта.');
    }
    const pool = new Pool({
        connectionString:process.env.DATABASE_URL,
        options:'-c timezone=Europe/Moscow'
    });
    try {
        await bootstrap(pool);
        const adapters = createAdapters();
        const app = express();
        app.disable('x-powered-by');
        app.use((req,res,next) => {
            res.set('X-Content-Type-Options','nosniff');
            res.set('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'");
            next();
        });
        app.use('/api/v1',createApi(pool,adapters,publicOrigin));
        app.use(express.static(join(__dirname,'public')));
        const host=process.env.LAWAN_HOST || '127.0.0.1';
        const port=Number(process.env.PORT || 3000);
        const server=await new Promise((resolve,reject)=>{
            const listener=app.listen(port,host,()=>resolve(listener));
            listener.once('error',reject);
        });
        let scanning=false;
        const tick=async()=>{
            if(scanning) return;
            scanning=true;
            try {
                await scanDeadlines(pool,adapters);
                if(adapters.drive?.flush) await adapters.drive.flush(pool);
            } catch(error) { console.error('Фоновая обработка:',error.message); }
            finally { scanning=false; }
        };
        let syncing=false;
        const sync=async()=>{
            if(syncing) return;
            syncing=true;
            try { await syncConnectedCalendars(pool,adapters.calendar); }
            catch(error) { console.error('Синхронизация календаря:',error.message); }
            finally { syncing=false; }
        };
        const syncTimer=setInterval(sync,60_000);
        syncTimer.unref();
        const timer=setInterval(tick,30_000);
        timer.unref();
        void tick();
        console.log('Lawan: http://' + host + ':' + server.address().port);
        async function stop() {
            clearInterval(timer); clearInterval(syncTimer);
            server.close();
            await pool.end();
        }
        process.once('SIGINT',stop);
        process.once('SIGTERM',stop);
        return { server, pool, stop };
    } catch(error) {
        await pool.end();
        throw error;
    }
}
if(require.main===module) start().catch(error=>{
    console.error(error.message);
    process.exitCode=1;
});
module.exports={start};
