const { handleRequest } = require('../app');

module.exports = async function handler(req, res) {
  await handleRequest(req, res);
};
