// frontend/lib/published-tables.ts
/**
 * Types for a product record as stored in the published, added and
 * candidate documents (and in frontend/lib/published.json, the seed file
 * scripts/nerd_documents.py pushes to Firestore). Type-only: records are
 * read through lib/server/documents-read.ts, not from this module.
 */

export interface PublishedResourceLink {
  text: string;
  url: string;
}

export interface PublishedSupportContact {
  type: "email" | "url";
  value: string;
  label?: string | null;
}

export interface PublishedAcrReport {
  title: string;
  url: string | null;
  version: string | null;
  date: string | null;
  auditor_name: string | null;
  auditor_url: string | null;
}

export interface PublishedProductRecord {
  slug: string;
  product_name: string;
  ncademi_product_url: string;
  vendor_name: string | null;
  vendor_directory_url: string | null;
  product_website_url: string | null;
  product_description: string | null;
  vendor_resources: PublishedResourceLink[];
  other_resources: PublishedResourceLink[];
  support_contacts: PublishedSupportContact[];
  acr_reports: PublishedAcrReport[];
  last_updated: string | null;
  ai_insights: string | null;
  /**
   * Editor workflow metadata (see app/editor's TRACKING fieldset).
   * Decoupled into frontend/lib/tracking.json (keyed by product_name) and
   * merged back in at read time by lib/local-data.ts and the /api/local/*
   * routes -- the snapshot files themselves no longer carry these keys, and
   * neither does a fresh live-scrape. Optional because a record with no
   * tracking.json row simply omits them; published-validate.ts's
   * OPTIONAL_STRING_FIELDS still validates any that are present. See
   * lib/tracking.ts.
   */
  tracking_priority?: string | null;
  tracking_status?: string | null;
  tracking_gatherer?: string | null;
  tracking_reviewer?: string | null;
}
