module.exports = {
  apps: [
    {
      name: 'educonnect-backend',
      script: 'src/app.js',
      cwd: __dirname,
      // Single fork instance is intentional while using SQLite + in-memory live classroom/webinar maps.
      // For multi-core clustering / 1000+ simultaneous writers, switch DB_CLIENT=pg and add Redis Socket.IO adapter.
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      exp_backoff_restart_delay: 200,
      kill_timeout: 5000,
      listen_timeout: 10000,
      node_args: '--max-old-space-size=512',
      env: {
        NODE_ENV: 'production',
      },
      env_production: {
        NODE_ENV: 'production',
      },
    },
  ],
};
