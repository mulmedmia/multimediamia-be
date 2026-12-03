import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  extractDriveFolderId,
  normalizeSearchText,
  parseCertificateFileName,
  mapDriveFileToCertificate,
  rankAndFilterCertificates,
} from "../src/services/certificate.service.js";

describe("Certificate Service Suite", () => {
  describe("extractDriveFolderId", () => {
    test("should return raw folder ID as-is", () => {
      assert.equal(
        extractDriveFolderId("1AbCdEfGhIjKlMnOpQrStUvWxYz_12345"),
        "1AbCdEfGhIjKlMnOpQrStUvWxYz_12345"
      );
    });

    test("should extract folder ID from standard Drive folder URL", () => {
      assert.equal(
        extractDriveFolderId(
          "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing"
        ),
        "1AbCdEfGhIjKlMnOpQrStUvWxYz"
      );
    });

    test("should extract folder ID from multi-account Drive URL", () => {
      assert.equal(
        extractDriveFolderId(
          "https://drive.google.com/drive/u/0/folders/1XyZ987654321-abc_def"
        ),
        "1XyZ987654321-abc_def"
      );
    });

    test("should extract folder ID from open?id= URL", () => {
      assert.equal(
        extractDriveFolderId("https://drive.google.com/open?id=1OpenIdTest123"),
        "1OpenIdTest123"
      );
    });
  });

  describe("parseCertificateFileName", () => {
    test("should parse standard MIA 2026 certificate filename with .pdf", () => {
      const parsed = parseCertificateFileName(
        "Muhammad Boby Pratama_Certificate_Multimedia In Action (MIA) 2026.pdf"
      );
      assert.equal(parsed.participantName, "Muhammad Boby Pratama");
      assert.equal(parsed.certificateTitle, "Multimedia In Action (MIA) 2026");
    });

    test("should parse standard filename without .pdf and case-insensitive separator", () => {
      const parsed = parseCertificateFileName(
        "Rafki Aulia Hazli_certificate_Multimedia In Action (MIA) 2026"
      );
      assert.equal(parsed.participantName, "Rafki Aulia Hazli");
      assert.equal(parsed.certificateTitle, "Multimedia In Action (MIA) 2026");
    });

    test("should handle fallback filename without _Certificate_ separator", () => {
      const parsed = parseCertificateFileName("Nurfadilah Handayani Lawely.pdf");
      assert.equal(parsed.participantName, "Nurfadilah Handayani Lawely");
      assert.equal(parsed.certificateTitle, "Multimedia In Action (MIA) 2026");
    });
  });

  describe("rankAndFilterCertificates", () => {
    const sampleItems = [
      mapDriveFileToCertificate({
        id: "file-1",
        name: "Muhammad Boby Pratama_Certificate_Multimedia In Action (MIA) 2026.pdf",
        size: "245000",
      }),
      mapDriveFileToCertificate({
        id: "file-2",
        name: "Boby Santoso_Certificate_Multimedia In Action (MIA) 2026.pdf",
        size: "240000",
      }),
      mapDriveFileToCertificate({
        id: "file-3",
        name: "Muhammad Rizki_Certificate_Multimedia In Action (MIA) 2026.pdf",
        size: "250000",
      }),
      mapDriveFileToCertificate({
        id: "file-4",
        name: "Muhammad Boby Pratama_Certificate_Finalis Multimedia In Action (MIA) 2026.pdf",
        size: "260000",
      }),
    ];

    test("should return empty results when query is shorter than 3 characters", () => {
      const res = rankAndFilterCertificates(sampleItems, "bo");
      assert.equal(res.certificates.length, 0);
      assert.equal(res.totalMatches, 0);
    });

    test("should prioritize exact match over partial match and return multiple certs for same person", () => {
      const res = rankAndFilterCertificates(sampleItems, "  muhammad boby pratama ");
      assert.equal(res.totalMatches, 2);
      assert.equal(res.certificates[0].participant_name, "Muhammad Boby Pratama");
      assert.equal(res.certificates[1].participant_name, "Muhammad Boby Pratama");
      assert.ok(
        res.certificates[0].download_url.includes("export=download&id=file-")
      );
    });

    test("should match partial multi-word queries case-insensitively", () => {
      const res = rankAndFilterCertificates(sampleItems, "boby pratama");
      assert.equal(res.totalMatches, 2);
      assert.equal(res.certificates[0].participant_name, "Muhammad Boby Pratama");
    });

    test("should prioritize startsWith over middle substring match", () => {
      const res = rankAndFilterCertificates(sampleItems, "boby");
      assert.equal(res.totalMatches, 3);
      assert.equal(res.certificates[0].participant_name, "Boby Santoso");
    });

    test("should enforce search limit and set truncated flag", () => {
      const res = rankAndFilterCertificates(sampleItems, "muhammad", 2);
      assert.equal(res.totalMatches, 3);
      assert.equal(res.certificates.length, 2);
      assert.equal(res.truncated, true);
    });
  });

  describe("normalizeSearchText", () => {
    test("should normalize extra spaces, case, and punctuation", () => {
      assert.equal(
        normalizeSearchText("  M.  Boby,   Pratama  "),
        "m boby pratama"
      );
    });
  });
});
