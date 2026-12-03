const fs = require('node:fs');
const path = require('node:path');
const { X509Certificate } = require('node:crypto');

async function main() {
    const value = process.env.GIGACHAT_CA_PEM_BASE64;
    if (!value) {
        throw new Error('В Timeweb не задана переменная GIGACHAT_CA_PEM_BASE64');
    }

    const pem = Buffer.from(value, 'base64');
    new X509Certificate(pem);

    const directory = path.join(__dirname, 'certs');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'russian_trusted_root_ca.pem'), pem);
    console.log('GigaChat CA: loaded');

    await require('./workspace/server.js').start();
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});