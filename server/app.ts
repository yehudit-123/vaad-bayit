import express from 'express';
import './lib/firebase';
import authRouter from './routes/auth';
import seedRouter from './routes/seed';
import ledgerRouter from './routes/ledger';
import bankRouter from './routes/bank';
import ownerRouter from './routes/owner';
import serviceCallsRouter from './routes/serviceCalls';
import ownerAuthorizedUsersRouter from './routes/ownerAuthorizedUsers';
import reportsRouter from './routes/reports';
import ownerReportsRouter from './routes/ownerReports';
import adminRouter from './routes/admin';
import adminApartmentsRouter from './routes/adminApartments';
import adminApartmentDetailsRouter from './routes/adminApartmentDetails';
import expensesRouter from './routes/expenses';
import recurringExpensesRouter from './routes/recurringExpenses';
import dashboardSummaryRouter from './routes/dashboardSummary';
import ownershipRouter from './routes/ownership';
import serviceCallsAdminRouter from './routes/serviceCallsAdmin';
import documentsRouter from './routes/documents';
import auditLogsRouter from './routes/auditLogs';
import pdfSamplesRouter from './routes/pdfSamples';
import verifiedDocsRouter from './routes/verifiedDocs';
import debtDocumentsRouter from './routes/debtDocuments';
import notificationsRouter from './routes/notifications';
import notificationRulesRouter from './routes/notificationRules';
import ownerContactRouter from './routes/ownerContact';
import storageRouter from './routes/storage';
import paymentsRouter from './routes/payments';
import paymentsMockRouter from './routes/paymentsMock';
import {
  firestoreReadCounterMiddleware,
  getDailyReadSummary,
  getEndpointReadStats,
  resetEndpointReadStats
} from './lib/readCounter';
import { apiAccessControl } from './lib/accessPolicy';
import { sanitizeServerErrors } from './lib/errorResponses';
import adminOwnerAccountsRouter from './routes/adminOwnerAccounts';

/**
 * Builds the Express app with every API router and the JSON 404 for unknown /api paths.
 * Vite (development) or static files + SPA fallback (production) are attached AFTER this
 * by server.ts, so an /api request can never fall through to index.html.
 */
export function createApp(): express.Express {
  const app = express();

  app.use(
    express.json({
      limit: '15mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.use(firestoreReadCounterMiddleware);

  // 5xx answers never carry exception text (SPEC A11); the detail is logged on the server.
  app.use('/api', sanitizeServerErrors);

  // Deny by default: every /api request passes the central access policy BEFORE any router.
  app.use(apiAccessControl);

  if (process.env.NODE_ENV !== 'production') {
    app.get('/api/dev/read-metrics', (_req, res) => {
      return res.json({
        success: true,
        daily: getDailyReadSummary(),
        stats: getEndpointReadStats()
      });
    });
    app.post('/api/dev/read-metrics/reset', (_req, res) => {
      resetEndpointReadStats();
      return res.json({
        success: true,
        daily: getDailyReadSummary()
      });
    });
  }

  // Wire topic API routers
  app.use('/api', authRouter);
  app.use('/api', seedRouter);
  app.use('/api', ledgerRouter);
  app.use('/api', bankRouter);
  app.use('/api', ownerRouter);
  app.use('/api', serviceCallsRouter);
  app.use('/api', ownerAuthorizedUsersRouter);
  app.use('/api', reportsRouter);
  app.use('/api', ownerReportsRouter);
  app.use('/api', adminRouter);
  app.use('/api', adminApartmentsRouter);
  app.use('/api', adminApartmentDetailsRouter);
  app.use('/api', expensesRouter);
  app.use('/api', recurringExpensesRouter);
  app.use('/api', dashboardSummaryRouter);
  app.use('/api', ownershipRouter);
  app.use('/api', serviceCallsAdminRouter);
  app.use('/api', documentsRouter);
  app.use('/api', auditLogsRouter);
  app.use('/api', pdfSamplesRouter);
  app.use('/api', verifiedDocsRouter);
  app.use('/api', debtDocumentsRouter);
  app.use('/api', notificationsRouter);
  app.use('/api', notificationRulesRouter);
  app.use('/api', ownerContactRouter);
  app.use('/api', adminOwnerAccountsRouter);
  app.use('/api', paymentsRouter);
  app.use('/api', paymentsMockRouter);
  app.use('/', storageRouter);

  // Any unknown /api/* path must return a JSON 404, never index.html.
  app.all(['/api', '/api/*'], (req, res) => {
    return res.status(404).json({
      error: 'not_found',
      message: `נתיב ה-API המבוקש אינו קיים (${req.method} ${req.originalUrl || req.path})`,
      path: req.originalUrl || req.path
    });
  });

  return app;
}
