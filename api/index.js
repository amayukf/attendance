const app = require('../server');

module.exports = async (req, res) => {
  await app.ensureReady();
  return app(req, res);
};
