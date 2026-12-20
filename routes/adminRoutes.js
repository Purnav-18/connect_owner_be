const express = require('express');
const {
  clearAccount,
  deleteAccount,
  generateSerials,
  getAdminDashboard,
  updateAccount,
} = require('../controllers/accountController');
const {
  deleteBackupHistoryItem,
  downloadBackupJson,
  exportBackupToTarget,
  getRestoreStatus,
  importBackupIntoCurrentDb,
} = require('../controllers/backupController');
const {
  deleteOrder,
  listOrders,
  updateOrderStatus,
} = require('../controllers/orderController');
const {
  getSession,
  login,
  logout,
  requireAdmin,
} = require('../middleware/adminAuth');
const { requireSameOriginForMutations } = require('../middleware/security');

const router = express.Router();

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.use(requireSameOriginForMutations);

router.post('/login', login);
router.get('/session', requireAdmin, getSession);
router.post('/logout', logout);
router.get('/dashboard', requireAdmin, getAdminDashboard);
router.post('/serials', requireAdmin, generateSerials);
router.put('/accounts/:serialNumber', requireAdmin, updateAccount);
router.post('/accounts/:serialNumber/clear', requireAdmin, clearAccount);
router.delete('/accounts/:serialNumber', requireAdmin, deleteAccount);
router.get('/orders', requireAdmin, listOrders);
router.patch('/orders/:orderNumber/status', requireAdmin, updateOrderStatus);
router.delete('/orders/:orderNumber', requireAdmin, deleteOrder);
router.get('/restore/status', requireAdmin, getRestoreStatus);
router.delete('/restore/history/:id', requireAdmin, deleteBackupHistoryItem);
router.get('/restore/download', requireAdmin, downloadBackupJson);
router.post('/restore/export', requireAdmin, exportBackupToTarget);
router.post('/restore/import', requireAdmin, importBackupIntoCurrentDb);

module.exports = router;
