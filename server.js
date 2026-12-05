const http = require('node:http');
const { ensureReady } = require('./db');
const { handleRequest } = require('./app');

const PORT = Number(process.env.PORT || 3000);

ensureReady()
  .then(() => {
    const server = http.createServer((req, res) => {
      handleRequest(req, res);
    });

    server.listen(PORT, () => {
      console.log('');
      console.log('  ======================================================');
      console.log('   VITALOOK - Vive bien • Compra mejor');
      console.log(`   Tienda Clientes : http://localhost:${PORT}`);
      console.log(`   Panel Admin     : http://localhost:${PORT}/admin`);
      console.log('  ======================================================');
      console.log('');
    });
  })
  .catch((err) => {
    console.error('Error al iniciar Vitalook:', err);
    process.exit(1);
  });
