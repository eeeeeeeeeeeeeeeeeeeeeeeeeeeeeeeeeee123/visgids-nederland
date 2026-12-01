'use strict';

const serverless = require('serverless-http');
const app = require('../../src/app');

const handler = serverless(app);

module.exports.handler = async (event, context) => {
  event.path = event.path.replace(/^\/api/, '') || '/';
  if (event.rawUrl) event.rawUrl = event.rawUrl.replace(/\/api(\/|$)/, '$1');
  return handler(event, context);
};
