const dns = require('node:dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const mongoose = require('mongoose');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { createApp } = require('./app');

const port = Number.parseInt(process.env.PORT, 10);
const host = process.env.HOST;
const mongoUri = process.env.MONGODB_URI;

const app = createApp();
let activeServer = null;
let isShuttingDown = false;

async function shutdownServer(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`${signal} received. Closing Connect server...`);

  try {
    if (activeServer) {
      await new Promise((resolve) => activeServer.close(resolve));
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
    }
    process.exit(0);
  } catch (error) {
    console.error('Error during shutdown:', error.message);
    process.exit(1);
  }
}

async function startServer() {
  if (!mongoUri) {
    throw new Error('MONGODB_URI is required in backend/.env.');
  }
  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB.');
  activeServer = app.listen(port, host, () => {
    console.log(`Server is running on http://${host}:${port}`);
  });
}

process.on('SIGINT', () => {
  void shutdownServer('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdownServer('SIGTERM');
});

startServer().catch((error) => {
  console.error('Could not connect to MongoDB:', error.message);
  process.exitCode = 1;
});
