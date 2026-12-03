const DRIVE_API_BASE_URL = "https://www.googleapis.com/drive/v3/files";
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 menit
const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 15;
const MIN_QUERY_LENGTH = 3;

let cachedCertificates = null;
let cacheExpiresAt = 0;
let cachedAt = null;
let inFlightFetchPromise = null;

/**
 * Mengekstrak Google Drive Folder ID baik dari ID mentah maupun URL folder Google Drive.
 * Contoh didukung:
 * - "1AbCdEfGhIjKlMnOpQrStUvWxYz"
 * - "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing"
 * - "https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz"
 * - "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz"
 */
export function extractDriveFolderId(rawValue) {
  if (!rawValue || typeof rawValue !== "string") return "";
  const trimmed = rawValue.trim();
  if (!trimmed) return "";

  const folderPathMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderPathMatch?.[1]) {
    return folderPathMatch[1];
  }

  const queryIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryIdMatch?.[1]) {
    return queryIdMatch[1];
  }

  return trimmed;
}

/**
 * Normalisasi teks untuk pencocokan nama yang toleran terhadap kapitalisasi & spasi ganda.
 */
export function normalizeSearchText(text) {
  if (!text || typeof text !== "string") return "";
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[._,-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Mem-parse nama file sertifikat dengan format:
 * "Muhammad Boby Pratama_Certificate_Multimedia In Action (MIA) 2026.pdf"
 */
export function parseCertificateFileName(fileName) {
  const safeName = typeof fileName === "string" ? fileName.trim() : "";
  const withoutExt = safeName.replace(/\.pdf$/i, "").trim();

  const certSeparatorMatch = withoutExt.match(/^(.*?)_certificate_(.*)$/i);
  if (certSeparatorMatch) {
    const participantName = certSeparatorMatch[1].replace(/\s+/g, " ").trim();
    const certificateTitle = certSeparatorMatch[2].replace(/\s+/g, " ").trim();
    return {
      participantName: participantName || withoutExt,
      certificateTitle: certificateTitle || "Multimedia In Action (MIA) 2026",
    };
  }

  const underscoreParts = withoutExt.split("_").map((p) => p.trim()).filter(Boolean);
  if (underscoreParts.length >= 2) {
    return {
      participantName: underscoreParts[0],
      certificateTitle: underscoreParts.slice(1).join(" - "),
    };
  }

  return {
    participantName: withoutExt,
    certificateTitle: "Multimedia In Action (MIA) 2026",
  };
}

/**
 * Mengubah objek file mentah dari Google Drive API menjadi item sertifikat terstruktur.
 */
export function mapDriveFileToCertificate(file) {
  const { participantName, certificateTitle } = parseCertificateFileName(file.name);
  const parsedSize = file.size !== undefined && file.size !== null ? Number(file.size) : null;

  return {
    id: file.id,
    participant_name: participantName,
    certificate_title: certificateTitle,
    file_name: file.name,
    size: Number.isFinite(parsedSize) ? parsedSize : null,
    modified_time: file.modifiedTime || null,
    download_url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(file.id)}`,
    preview_url: `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`,
    _normalizedName: normalizeSearchText(participantName),
    _normalizedFile: normalizeSearchText(file.name),
  };
}

function getCacheTtlMs() {
  const ttlMinutes = Number(process.env.CERTIFICATE_CACHE_TTL_MINUTES);
  if (Number.isFinite(ttlMinutes) && ttlMinutes > 0) {
    return ttlMinutes * 60 * 1000;
  }
  return DEFAULT_CACHE_TTL_MS;
}

/**
 * Mengambil seluruh daftar file PDF sertifikat dari folder Google Drive (mendukung pagination > 1000 file).
 */
async function fetchAllCertificatesFromDrive() {
  const apiKey = (process.env.GOOGLE_DRIVE_API_KEY || "").trim();
  const folderId = extractDriveFolderId(process.env.GOOGLE_DRIVE_CERTIFICATE_FOLDER_ID || "");

  if (!apiKey || !folderId) {
    const err = new Error(
      "Konfigurasi Google Drive sertifikat belum lengkap. Hubungi panitia/admin."
    );
    err.statusCode = 503;
    err.code = "CERTIFICATE_CONFIG_MISSING";
    throw err;
  }

  const allFiles = [];
  let pageToken = null;
  let pageCount = 0;
  const maxPages = 20; // Safety guard (hingga 20.000 file)

  do {
    pageCount += 1;
    const query = `'${folderId}' in parents and trashed = false and mimeType = 'application/pdf'`;
    const params = new URLSearchParams({
      q: query,
      fields: "nextPageToken,files(id,name,size,mimeType,modifiedTime)",
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      key: apiKey,
    });

    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    let res;
    try {
      res = await fetch(`${DRIVE_API_BASE_URL}?${params.toString()}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
    } catch (fetchErr) {
      const err = new Error("Gagal terhubung ke server Google Drive. Silakan coba lagi.");
      err.statusCode = 502;
      err.cause = fetchErr;
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!res.ok) {
      let driveMsg = `Google Drive API error (${res.status})`;
      try {
        const body = await res.json();
        if (body?.error?.message) {
          driveMsg = body.error.message;
        }
      } catch {
        // Abaikan jika body bukan JSON
      }
      const err = new Error(`Gagal memuat data sertifikat dari Google Drive: ${driveMsg}`);
      err.statusCode = 502;
      throw err;
    }

    const payload = await res.json();
    if (Array.isArray(payload.files)) {
      allFiles.push(...payload.files);
    }
    pageToken = payload.nextPageToken || null;
  } while (pageToken && pageCount < maxPages);

  return allFiles.map(mapDriveFileToCertificate);
}

/**
 * Mengambil daftar sertifikat dengan in-memory cache dan deduplikasi request bersamaan.
 */
async function getCertificatesList({ forceRefresh = false } = {}) {
  const now = Date.now();

  if (!forceRefresh && cachedCertificates && now < cacheExpiresAt) {
    return {
      items: cachedCertificates,
      cachedAt,
    };
  }

  if (inFlightFetchPromise) {
    return inFlightFetchPromise;
  }

  inFlightFetchPromise = (async () => {
    try {
      const items = await fetchAllCertificatesFromDrive();
      const timestamp = new Date().toISOString();
      cachedCertificates = items;
      cachedAt = timestamp;
      cacheExpiresAt = Date.now() + getCacheTtlMs();
      return { items, cachedAt: timestamp };
    } catch (err) {
      // Jika refresh gagal tetapi cache lama tersedia (dan bukan permintaan paksa), gunakan cache lama sebagai fallback
      if (!forceRefresh && cachedCertificates) {
        console.warn("[CertificateService] Using stale cache due to Drive fetch error:", err.message);
        return { items: cachedCertificates, cachedAt };
      }
      throw err;
    } finally {
      inFlightFetchPromise = null;
    }
  })();

  return inFlightFetchPromise;
}

/**
 * Memfilter dan mengurutkan sertifikat berdasarkan relevansi nama peserta.
 */
export function rankAndFilterCertificates(items, rawQuery, limit = DEFAULT_SEARCH_LIMIT) {
  const normalizedQuery = normalizeSearchText(rawQuery);
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);

  if (normalizedQuery.length < MIN_QUERY_LENGTH || queryTokens.length === 0) {
    return {
      certificates: [],
      totalMatches: 0,
      truncated: false,
    };
  }

  const safeLimit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, Number(limit) || DEFAULT_SEARCH_LIMIT));
  const scored = [];

  for (const item of items) {
    const normName = item._normalizedName ?? normalizeSearchText(item.participant_name);
    const normFile = item._normalizedFile ?? normalizeSearchText(item.file_name);
    const nameWords = normName.split(" ").filter(Boolean);

    const allTokensInName = queryTokens.every((token) => normName.includes(token));
    const allTokensInFile = !allTokensInName && queryTokens.every((token) => normFile.includes(token));

    if (!allTokensInName && !allTokensInFile) {
      continue;
    }

    let score = 40;
    if (normName === normalizedQuery) {
      score = 100;
    } else if (normName.startsWith(normalizedQuery)) {
      score = 90;
    } else if (normName.includes(normalizedQuery)) {
      score = 80;
    } else if (
      allTokensInName &&
      queryTokens.every((token) => nameWords.some((word) => word.startsWith(token)))
    ) {
      score = 70;
    } else if (allTokensInName) {
      score = 60;
    }

    scored.push({ item, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.participant_name.localeCompare(b.item.participant_name, "id", {
      sensitivity: "base",
    });
  });

  const totalMatches = scored.length;
  const certificates = scored.slice(0, safeLimit).map(({ item }) => ({
    id: item.id,
    participant_name: item.participant_name,
    certificate_title: item.certificate_title,
    file_name: item.file_name,
    size: item.size,
    download_url: item.download_url,
    preview_url: item.preview_url,
  }));

  return {
    certificates,
    totalMatches,
    truncated: totalMatches > safeLimit,
  };
}

/**
 * Mencari sertifikat peserta berdasarkan nama.
 */
export async function searchCertificates(rawQuery, { limit = DEFAULT_SEARCH_LIMIT } = {}) {
  const { items, cachedAt: lastSyncedAt } = await getCertificatesList();
  const { certificates, totalMatches, truncated } = rankAndFilterCertificates(
    items,
    rawQuery,
    limit
  );

  return {
    certificates,
    meta: {
      query: rawQuery.trim(),
      totalMatches,
      returned: certificates.length,
      truncated,
      cachedAt: lastSyncedAt,
    },
  };
}

/**
 * Memaksa pembaruan cache sertifikat dari Google Drive (khusus Admin).
 */
export async function refreshCertificateCache() {
  const { items, cachedAt: lastSyncedAt } = await getCertificatesList({ forceRefresh: true });
  return {
    totalCertificates: items.length,
    cachedAt: lastSyncedAt,
  };
}

/**
 * Reset cache (digunakan untuk pengujian / unit test).
 */
export function clearCertificateCache() {
  cachedCertificates = null;
  cacheExpiresAt = 0;
  cachedAt = null;
  inFlightFetchPromise = null;
}

export { MIN_QUERY_LENGTH };
