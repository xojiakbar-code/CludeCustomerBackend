// ============================================================
// CLUSTER - 1 000 000 USER UCHUN - SUPABASE VERSIYA
// ============================================================

const cluster = require('cluster');
const os = require('os');

if (cluster.isMaster) {
    const numCPUs = os.cpus().length;
    console.log(`🚀 Master ${process.pid} ishga tushdi`);
    console.log(`💻 ${numCPUs} ta yadro topildi`);
    console.log(`🔥 1 000 000 user uchun tayyor!`);

    // Har bir yadro uchun worker
    for (let i = 0; i < numCPUs; i++) {
        cluster.fork();
    }

    cluster.on('exit', (worker, code, signal) => {
        console.log(`⚠ Worker ${worker.process.pid} to'xtadi. Qayta ishga tushirilmoqda...`);
        cluster.fork();
    });

    // Graceful shutdown
    process.on('SIGINT', () => {
        console.log('\n⏹ Barcha workerlar to\'xtatilmoqda...');
        for (const id in cluster.workers) {
            cluster.workers[id].kill();
        }
        process.exit(0);
    });

    process.on('SIGTERM', () => {
        console.log('\n⏹ SIGTERM — Barcha workerlar to\'xtatilmoqda...');
        for (const id in cluster.workers) {
            cluster.workers[id].kill();
        }
        process.exit(0);
    });
} else {
    require('./server');
    console.log(`✅ Worker ${process.pid} ishga tushdi`);
}
