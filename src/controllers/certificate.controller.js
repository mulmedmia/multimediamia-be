import {
  searchCertificates,
  refreshCertificateCache,
  MIN_QUERY_LENGTH,
} from "../services/certificate.service.js";
import { response } from "../utils/response.js";

/**
 * GET /api/v1/certificates/search?q=<nama>
 * Publik: mencari sertifikat peserta berdasarkan nama lengkap.
 */
export const searchCertificatesController = async (req, res) => {
  try {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";

    if (!rawQuery) {
      return response.validation(
        res,
        { q: "Nama peserta wajib diisi" },
        "Masukkan nama peserta untuk mencari sertifikat"
      );
    }

    if (rawQuery.length < MIN_QUERY_LENGTH) {
      return response.validation(
        res,
        { q: `Masukkan minimal ${MIN_QUERY_LENGTH} karakter nama peserta` },
        `Masukkan minimal ${MIN_QUERY_LENGTH} karakter untuk mencari sertifikat`
      );
    }

    if (rawQuery.length > 100) {
      return response.validation(
        res,
        { q: "Nama pencarian maksimal 100 karakter" },
        "Kata kunci pencarian terlalu panjang"
      );
    }

    const limit = req.query.limit ? parseInt(req.query.limit, 10) : undefined;
    const result = await searchCertificates(rawQuery, { limit });

    return response.success(
      res,
      result,
      result.certificates.length > 0
        ? "Sertifikat berhasil ditemukan"
        : "Sertifikat tidak ditemukan untuk nama tersebut"
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return response.error(
      res,
      error.message || "Gagal mencari sertifikat",
      statusCode
    );
  }
};

/**
 * POST /api/v1/certificates/refresh
 * Admin Only: memaksa refresh cache daftar sertifikat dari Google Drive.
 */
export const refreshCertificateCacheController = async (req, res) => {
  try {
    const result = await refreshCertificateCache();
    return response.success(
      res,
      result,
      `Cache sertifikat berhasil diperbarui (${result.totalCertificates} sertifikat)`
    );
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return response.error(
      res,
      error.message || "Gagal memperbarui cache sertifikat",
      statusCode
    );
  }
};
