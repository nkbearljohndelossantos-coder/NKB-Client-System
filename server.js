process.env.TZ = 'Asia/Manila';
require('dotenv').config();
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const errorHandler = require('./middleware/errorHandler');

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

app.set('trust proxy', 1);

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdn.tailwindcss.com", "https://cdn.jsdelivr.net"],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            styleSrcAttr: ["'unsafe-inline'"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "blob:"],
            connectSrc: ["'self'", "https://cdn.jsdelivr.net"]
        }
    },
    crossOriginEmbedderPolicy: false
}));

const allowedOrigin = process.env.CORS_ORIGIN || process.env.APP_URL;
if (isProduction && allowedOrigin) {
    app.use(cors({
        origin: allowedOrigin.split(',').map(o => o.trim()),
        credentials: true
    }));
} else {
    app.use(cors({ origin: true, credentials: true }));
}

// Universal robust body parsing (handles JSON, urlencoded, raw strings, and malformed headers seamlessly)
app.use((req, res, next) => {
    // Only parse if method is POST, PUT, PATCH, DELETE
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        let rawData = '';
        let bytesReceived = 0;
        const MAX_BODY_BYTES = 50 * 1024 * 1024; // 50MB ceiling for high-res attachments / batch operations
        let exceeded = false;

        req.setEncoding('utf8');
        req.on('data', chunk => {
            if (exceeded) return;
            bytesReceived += Buffer.byteLength(chunk);
            if (bytesReceived > MAX_BODY_BYTES) {
                exceeded = true;
                req.pause();
                return res.status(413).json({
                    success: false,
                    error: 'PAYLOAD_TOO_LARGE',
                    message: 'Request payload exceeds 50MB ceiling.'
                });
            }
            rawData += chunk;
        });
        req.on('end', () => {
            if (exceeded) return;
            req.rawBody = rawData;
            if (rawData && rawData.trim()) {
                const trimmed = rawData.trim();
                if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
                    try {
                        req.body = JSON.parse(trimmed);
                    } catch (e) {
                        try {
                            const params = new URLSearchParams(trimmed);
                            req.body = Object.fromEntries(params.entries());
                        } catch (e2) {
                            req.body = {};
                        }
                    }
                } else {
                    try {
                        const params = new URLSearchParams(trimmed);
                        req.body = Object.fromEntries(params.entries());
                    } catch (e) {
                        try {
                            req.body = JSON.parse(trimmed);
                        } catch (e2) {
                            req.body = {};
                        }
                    }
                }
            } else {
                req.body = req.body || {};
            }
            next();
        });
    } else {
        req.body = req.body || {};
        next();
    }
});

app.use(cookieParser());

// 1. Root path serves Client Portal first
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'client.html'));
});

// 2. Dedicated Staff Login endpoints
app.get(['/login', '/staff', '/staff-login'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Prevent stale browser caching for development and immediate UI updates
app.use((req, res, next) => {
    if (req.path.endsWith('.js') || req.path.endsWith('.html') || req.path.endsWith('.css')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
    next();
});

app.use(express.static(path.join(__dirname, 'public')));
const uploadsPath = path.join(__dirname, 'uploads');
if (!require('fs').existsSync(uploadsPath)) {
    try { require('fs').mkdirSync(uploadsPath, { recursive: true }); } catch (_) {}
}
app.use('/uploads', express.static(uploadsPath));

app.get('/favicon.ico', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'favicon.svg'));
});

// Testing Web Portal
app.get(['/test', '/qa'], (req, res) => {
    const testFile = path.join(__dirname, 'public', 'test.html');
    if (fs.existsSync(testFile)) {
        res.sendFile(testFile);
    } else {
        res.redirect('/admin.html');
    }
});

// COO Mobile Approval Web App
app.get(['/coo-approval', '/coo', '/executive-approval'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'coo-approval.html'));
});

// Official Receipt / Collection Receipt Generator
app.get(['/print-receipt', '/receipt'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'print-receipt.html'));
});

// Official Finished Product Requisition Form Printable
app.get(['/print-requisition', '/print-product-requisition'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'print-product-requisition.html'));
});

// Developer Documentation Portal
app.get(['/api/docs', '/docs', '/developers'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'api-docs.html'));
});

app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        environment: process.env.NODE_ENV || 'development',
        database: process.env.DB_DRIVER || 'sqlite'
    });
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 1000 : parseInt(process.env.AUTH_RATE_LIMIT_MAX || '20', 10),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'TOO_MANY_REQUESTS',
        message: 'Too many authentication attempts. Please try again in 15 minutes.'
    }
});

function mountApiRoutes() {
    app.use('/api/auth/login', authLimiter);
    app.use('/api/auth', require('./routes/auth'));
    app.use('/api/products', require('./routes/products'));
    app.use('/api/clients', require('./routes/clients'));
    app.use('/api/orders', require('./routes/orders'));
    app.use('/api/job-orders', require('./routes/jobOrders'));
    app.use('/api/production', require('./routes/production'));
    app.use('/api/deliveries', require('./routes/deliveries'));
    app.use('/api/invoices', require('./routes/invoices'));
    app.use('/api/payments', require('./routes/payments'));
    app.use('/api/buffer-stock', require('./routes/bufferStock'));
    app.use('/api/reports', require('./routes/reports'));
    app.use('/api/audit-logs', require('./routes/auditLogs'));
    app.use('/api/users', require('./routes/users'));
    app.use('/api/employees', require('./routes/employees'));
    app.use('/api/supply-requests', require('./routes/supplyRequests'));
    app.use('/api/notifications', require('./routes/notifications'));
    app.use('/api/online-platforms', require('./routes/onlinePlatforms'));
    app.use('/api/chat', require('./routes/chat'));
    app.use('/api/formulations', require('./routes/formulations'));
    app.use('/api/api-keys', require('./routes/apiKeys'));
    app.use('/api/cheque-payables', require('./routes/chequePayables'));
    app.use('/api/bank-accounts', require('./routes/bankAccounts'));
    app.use('/api/it-management', require('./routes/itManagement'));
    app.use('/api/order-categories', require('./routes/orderCategories'));
    app.use('/api/raw-materials', require('./routes/rawMaterials'));
    app.use('/api/realtime', require('./routes/realtime'));
    app.use('/api/v1', require('./routes/v1/apiV1'));
}

function loadDatabaseAndRoutes() {
    try {
        require('./database/db');
        mountApiRoutes();
        app.use(errorHandler);
        console.log('✅ Database and API routes loaded');
        return true;
    } catch (error) {
        console.error('❌ Database/API startup failed:', error.message);
        app.use('/api', (req, res, next) => {
            if (req.path === '/health' || req.originalUrl === '/api/health') {
                return next();
            }
            return res.status(503).json({
                success: false,
                error: 'SERVICE_UNAVAILABLE',
                message: 'Database connection failed. Check Hostinger environment variables and run npm run migrate:mysql.'
            });
        });
        app.use(errorHandler);
        return false;
    }
}

loadDatabaseAndRoutes();

if (isTest) {
    // Tests import the app without binding a port.
} else {
    const server = app.listen(PORT, () => {
        console.log(`=======================================================`);
        console.log(`🚀 NKB MANUFACTURING CORPORATION SYSTEM IS RUNNING`);
        console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
        console.log(`🌐 Port: ${PORT}`);
        console.log(`🗄️  Database: ${process.env.DB_DRIVER || 'sqlite'}`);
        console.log(`=======================================================`);
    });

    // Background Telegram Bot SO Reminder scheduler (checks every 60s)
    const reminderInterval = setInterval(() => {
        try {
            const ordersRouter = require('./routes/orders');
            if (ordersRouter && typeof ordersRouter.evaluateOrderRemindersAndAutoPrioritize === 'function') {
                ordersRouter.evaluateOrderRemindersAndAutoPrioritize();
            }
        } catch (err) {
            console.warn('[ReminderScheduler] Notice:', err.message);
        }
    }, 60 * 1000);
    if (reminderInterval.unref) reminderInterval.unref();

    process.on('uncaughtException', (err) => {
        console.error('Unhandled Exception:', err);
    });
    process.on('unhandledRejection', (reason, promise) => {
        console.error('Unhandled Rejection at:', promise, 'reason:', reason);
    });
    process.on('SIGINT', () => {
        clearInterval(reminderInterval);
        server.close(() => process.exit(0));
    });
    process.on('SIGTERM', () => {
        clearInterval(reminderInterval);
        server.close(() => process.exit(0));
    });
}

module.exports = app;
