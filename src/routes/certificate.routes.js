import { Router } from "express";
import rateLimit from "express-rate-limit";
import {
  searchCertificatesController,
  refreshCertificateCacheController,
} from "../controllers/certificate.controller.js";
import { authenticateToken, isAdmin } from "../middleware/jwtAuth.js";

const router = Router();

// Rate limiter khusus pencarian sertifikat untuk mencegah scraping daftar nama peserta
const certificateSearchLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 menit
  max: 60, // Maksimal 60 pencarian per menit per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: false,
    message:
      "Terlalu banyak pencarian sertifikat dalam waktu singkat. Silakan tunggu sebentar dan coba lagi.",
  },
});

// GET /api/v1/certificates/search?q=<nama> - Publik
router.get("/search", certificateSearchLimiter, searchCertificatesController);

// POST /api/v1/certificates/refresh - Khusus Admin
router.post(
  "/refresh",
  authenticateToken,
  isAdmin,
  refreshCertificateCacheController
);

export default router;
