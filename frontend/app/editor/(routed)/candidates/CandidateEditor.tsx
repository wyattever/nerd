// frontend/app/editor/(routed)/candidates/CandidateEditor.tsx
"use client";

/**
 * Candidate tab's selected-record editor -- tracking fieldset, field
 * editors, and save/delete/promote handlers, split out of
 * CandidatesListPanel.tsx now that selection is a real route
 * (candidates/[slug]/page.tsx renders this) instead of local state. See
 * that page's header for why this does its own independent getCandidates()
 * read rather than sharing candidates/layout.tsx's.
 *
 * `slug` (the route param) only seeds `activeSlug`'s initial state -- this
 * component still remounts fresh (new local `products`/`etag`/etc. state)
 * on every real navigation to a different record, since Next renders a new
 * subtree below the persisting layout for each [slug] match. That's
 * deliberate: it's the same "no leaked draft between records" property the
 * legacy monolith got from `key={selected.slug}` on its field-editor
 * modals, just extended to the whole editor instead of one modal at a time.
 * `activeSlug` itself is settable, though -- see handleImport's own comment
 * for why a just-imported (not-yet-saved) record needs that instead of an
 * actual navigation.
 *
 * Delete and promote (`handlePromoteToAdded`) both navigate back to the
 * bare /editor/candidates leaf on success via router.push -- unlike the
 * pre-route version, the record being removed IS the current route, so
 * "deselect" now has to be an actual navigation rather than clearing local
 * state. router.push, not replace: leaving a back-button entry to the
 * (now-gone) record's URL is consistent with Phase 4's decision (documented
 * in the routing guide) not to fight back/forward navigation.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { ListingCard } from "@/components/ListingCard";
import { PublishedHeaderEditor, type HeaderFields } from "@/components/PublishedHeaderEditor";
import { PublishedVendorResourcesEditor } from "@/components/PublishedVendorResourcesEditor";
import { PublishedOtherResourcesEditor } from "@/components/PublishedOtherResourcesEditor";
import { PublishedSupportEditor } from "@/components/PublishedSupportEditor";
import { PublishedAcrEditor } from "@/components/PublishedAcrEditor";
import { ImportJsonModal } from "@/components/ImportJsonModal";
import { ImportCandidatesModal } from "@/components/ImportCandidatesModal";
import { AppSheetPushModal } from "@/components/AppSheetPushModal";
import type { CandidateImportAppliedBody } from "@/lib/server/candidate-import";
import { DeleteCandidateModal } from "@/components/DeleteCandidateModal";
import { CodeViewModal } from "@/components/CodeViewModal";
import { PasswordField } from "@/components/PasswordField";
import { toListingData } from "@/lib/editor-preview";
import { buildNcademiListingHtml } from "@/lib/ncademiPreview";
import type { PasswordRecord } from "@/lib/passwords";
import { USERS, fullName } from "@/lib/users";
import vendorsData from "@/lib/vendors.json";
import { useMessages } from "@/components/IntegratedListPanel";
import { useUnsavedChangesGuard } from "@/lib/useUnsavedChangesGuard";
import type { SnapshotMeta } from "@/lib/server/documents-read";
import type {
  PublishedAcrReport,
  PublishedProductRecord,
  PublishedResourceLink,
  PublishedSupportContact,
} from "@/lib/published-tables";

const RESEARCHER_NAMES = USERS.filter((u) => u.role === "Researcher").map(fullName);

interface VendorRegistryEntry {
  vendor_name: string;
  // vendors.json's own vendor_resources field is empty for every vendor in
  // the current data (never populated by either the migration script or
  // the live scraper -- see scripts/scrape_ncademi_live.py's
  // map_vendor_to_directory_record, which only classifies a resource as
  // vendor_resources when its source is exactly "Vendor", something no
  // vendor's source data has ever actually been tagged). The vendor-level
  // resources a product page's "From {Vendor}" section actually shows
  // (confirmed against a live page's source, e.g. Adobe Express) live in
  // other_resources instead -- read from there, not vendor_resources.
  other_resources: PublishedResourceLink[];
}
const VENDORS_REGISTRY: VendorRegistryEntry[] = vendorsData.vendors as unknown as VendorRegistryEntry[];

interface CandidateEditorProps {
  slug: string;
  initialProducts: PublishedProductRecord[];
  initialSchemaVersion: number | null;
  initialMeta: SnapshotMeta | null;
  initialEtag: string;
}

async function fetchDocument(url: string): Promise<{
  products: PublishedProductRecord[];
  schemaVersion: number | null;
  meta: SnapshotMeta | null;
  etag: string | null;
}> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} failed with ${res.status}`);
  const body = (await res.json()) as { $schema_version?: unknown; $meta?: unknown; products?: unknown; $etag?: unknown };
  // Header first, `$etag` (the same value, echoed into the body by the
  // route) as fallback -- see app/api/local/vendors/route.ts's GET for why
  // the header alone isn't reliable behind a compressing proxy such as a
  // Cloudflare tunnel, which strips the ETag header.
  const etag = res.headers.get("ETag") ?? (typeof body.$etag === "string" ? body.$etag : null);
  return {
    products: Array.isArray(body.products) ? (body.products as PublishedProductRecord[]) : [],
    schemaVersion: typeof body.$schema_version === "number" ? body.$schema_version : null,
    meta: body.$meta ? (body.$meta as SnapshotMeta) : null,
    etag,
  };
}

export function CandidateEditor({
  slug,
  initialProducts,
  initialSchemaVersion,
  initialMeta,
  initialEtag,
}: CandidateEditorProps) {
  const router = useRouter();

  const [products, setProducts] = useState<PublishedProductRecord[]>(initialProducts);
  const [schemaVersion] = useState(initialSchemaVersion);
  const [meta] = useState(initialMeta);
  const [etag, setEtag] = useState<string | null>(initialEtag);

  // Fetched once per mount, not per record. Kept current locally by
  // handleImport's POST and PasswordField's onSaved (see both below).
  const [passwordRecords, setPasswordRecords] = useState<PasswordRecord[]>([]);
  // Stays false if the fetch fails: now that the field is editable, an
  // unknown stored value must not be overwritable blind.
  const [passwordsLoaded, setPasswordsLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/local/passwords")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`GET failed with ${res.status}`))))
      .then((body: { passwords?: PasswordRecord[] }) => {
        if (!cancelled) {
          setPasswordRecords(Array.isArray(body.passwords) ? body.passwords : []);
          setPasswordsLoaded(true);
        }
      })
      .catch(() => {
        // Not surfaced as an error: passwordsLoaded stays false, so the
        // Password field renders read-only and cannot overwrite a stored
        // value nobody has seen.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Initialized from the `slug` route param, same value on every fresh
  // mount -- but tracked as its own state (rather than reading `slug`
  // directly) so handleImport can select a just-imported record locally.
  // A real navigation to that record's [slug] route would force
  // [slug]/page.tsx's Server Component to re-read getCandidates() from
  // disk, which doesn't have it yet (import is deliberately
  // not-yet-saved), producing that page's own "Record not found" state
  // instead of the review view. See handleImport below.
  const [activeSlug, setActiveSlug] = useState(slug);

  // Plain state, not a ref-vs-baseline comparison read during render --
  // this repo's eslint-plugin-react-hooks config (the React Compiler
  // ruleset) errors on reading a ref's `.current` in the render body. Set
  // true by updateProducts (every field edit/import routes through it) and
  // cleared explicitly on a successful save/delete/promote below.
  const [isDirty, setIsDirty] = useState(false);
  useUnsavedChangesGuard(isDirty);

  const updateProducts = useCallback((updater: (prev: PublishedProductRecord[]) => PublishedProductRecord[]) => {
    setProducts(updater);
    setIsDirty(true);
  }, []);

  const { setStatusMessage, setSaveError, setCreateAction, setBulkImportAction, setAppSheetPushAction } = useMessages();
  const [isSaving, startSaveTransition] = useTransition();

  const [isHeaderEditorOpen, setIsHeaderEditorOpen] = useState(false);
  const [isVendorResourcesEditorOpen, setIsVendorResourcesEditorOpen] = useState(false);
  const [isOtherResourcesEditorOpen, setIsOtherResourcesEditorOpen] = useState(false);
  const [isSupportEditorOpen, setIsSupportEditorOpen] = useState(false);
  const [isAcrEditorOpen, setIsAcrEditorOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isBulkImportModalOpen, setIsBulkImportModalOpen] = useState(false);
  const [isAppSheetPushModalOpen, setIsAppSheetPushModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isCodeModalOpen, setIsCodeModalOpen] = useState(false);

  const editHeaderButtonRef = useRef<HTMLButtonElement>(null);
  const editVendorResourcesButtonRef = useRef<HTMLButtonElement>(null);
  const editOtherResourcesButtonRef = useRef<HTMLButtonElement>(null);
  const editSupportButtonRef = useRef<HTMLButtonElement>(null);
  const editAcrButtonRef = useRef<HTMLButtonElement>(null);
  const deleteCandidateButtonRef = useRef<HTMLButtonElement>(null);
  const codeButtonRef = useRef<HTMLButtonElement>(null);

  // "Import Candidate" now renders in IntegratedListPanel.tsx's sidebar
  // footer (Phase 4.14) -- this component still owns the modal and its
  // handlers (the import target array/slug are local state here), so it
  // registers a trigger callback into the shared MessagesContext for the
  // footer button to call, and unregisters it on unmount/record change so
  // a stale handler from a previous record can't linger.
  useEffect(() => {
    setCreateAction(() => () => setIsImportModalOpen(true));
    return () => setCreateAction(null);
  }, [setCreateAction]);

  // "Bulk Import Candidates", registered the same way. A bulk import
  // reloads products from the server, so it is refused while there are
  // unsaved edits rather than silently discarding them.
  useEffect(() => {
    setBulkImportAction(() => () => {
      if (isDirty) {
        setStatusMessage("Save or discard your changes before a bulk import.");
        return;
      }
      setIsBulkImportModalOpen(true);
    });
    return () => setBulkImportAction(null);
  }, [setBulkImportAction, isDirty, setStatusMessage]);

  // "Push to AppSheet copy", registered the same way. Allowed with unsaved
  // edits: the push reads the saved data and changes nothing in NERD.
  // AppSheetPushModal returns focus to the footer button itself.
  useEffect(() => {
    setAppSheetPushAction(() => () => setIsAppSheetPushModalOpen(true));
    return () => setAppSheetPushAction(null);
  }, [setAppSheetPushAction]);

  const selected = useMemo(() => products.find((p) => p.slug === activeSlug) ?? null, [products, activeSlug]);

  const listing = useMemo(() => {
    if (!selected) return null;
    const globalVendor = VENDORS_REGISTRY.find((v) => v.vendor_name === selected.vendor_name);
    const previewRecord = {
      ...selected,
      vendor_resources: [...(selected.vendor_resources || []), ...(globalVendor?.other_resources || [])],
    };
    return toListingData(previewRecord);
  }, [selected]);

  // Same HTML string ListingCard.tsx builds for the live preview iframe --
  // the Code modal shows it as read-only text instead of rendering it. See
  // CodeViewModal.tsx's header comment.
  const codeHtml = useMemo(() => (listing ? buildNcademiListingHtml(listing) : ""), [listing]);

  // Matched by exact product_name, same convention as VENDORS_REGISTRY's
  // lookup above. Undefined (field blank) when the product has no row yet.
  // Shown and edited through PasswordField; in this editor a password is
  // generated only by handleImport's POST below -- PasswordField's PUT sets
  // the exact value typed.
  const password = useMemo(
    () => (selected ? passwordRecords.find((p) => p.product_name === selected.product_name) : undefined),
    [selected, passwordRecords]
  );

  const handleHeaderSave = useCallback(
    (fields: HeaderFields) => {
      updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, ...fields } : p)));
      setStatusMessage(`Updated header for ${fields.product_name} (not yet saved to disk).`);
    },
    [activeSlug, setStatusMessage, updateProducts]
  );
  const handleHeaderEditorClosed = useCallback(() => {
    setIsHeaderEditorOpen(false);
    editHeaderButtonRef.current?.focus();
  }, []);

  const handleVendorResourcesSave = useCallback(
    (resources: PublishedResourceLink[]) => {
      updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, vendor_resources: resources } : p)));
      setStatusMessage(
        `Updated vendor resources (${resources.length}) for ${selected?.product_name ?? "this record"} (not yet saved to disk).`
      );
    },
    [activeSlug, selected?.product_name, setStatusMessage, updateProducts]
  );
  const handleVendorResourcesEditorClosed = useCallback(() => {
    setIsVendorResourcesEditorOpen(false);
    editVendorResourcesButtonRef.current?.focus();
  }, []);

  const handleOtherResourcesSave = useCallback(
    (resources: PublishedResourceLink[]) => {
      updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, other_resources: resources } : p)));
      setStatusMessage(
        `Updated other resources (${resources.length}) for ${selected?.product_name ?? "this record"} (not yet saved to disk).`
      );
    },
    [activeSlug, selected?.product_name, setStatusMessage, updateProducts]
  );
  const handleOtherResourcesEditorClosed = useCallback(() => {
    setIsOtherResourcesEditorOpen(false);
    editOtherResourcesButtonRef.current?.focus();
  }, []);

  const handleSupportSave = useCallback(
    (contacts: PublishedSupportContact[]) => {
      updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, support_contacts: contacts } : p)));
      setStatusMessage(
        `Updated support contacts (${contacts.length}) for ${selected?.product_name ?? "this record"} (not yet saved to disk).`
      );
    },
    [activeSlug, selected?.product_name, setStatusMessage, updateProducts]
  );
  const handleSupportEditorClosed = useCallback(() => {
    setIsSupportEditorOpen(false);
    editSupportButtonRef.current?.focus();
  }, []);

  const handleAcrSave = useCallback(
    (reports: PublishedAcrReport[]) => {
      updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, acr_reports: reports } : p)));
      setStatusMessage(
        `Updated ACR reports (${reports.length}) for ${selected?.product_name ?? "this record"} (not yet saved to disk).`
      );
    },
    [activeSlug, selected?.product_name, setStatusMessage, updateProducts]
  );
  const handleAcrEditorClosed = useCallback(() => {
    setIsAcrEditorOpen(false);
    editAcrButtonRef.current?.focus();
  }, []);
  const handleCodeModalClosed = useCallback(() => {
    setIsCodeModalOpen(false);
    codeButtonRef.current?.focus();
  }, []);

  const handleImport = useCallback(
    async (record: PublishedProductRecord) => {
      if (products.some((p) => p.slug === record.slug)) {
        setStatusMessage(`Cannot import: slug "${record.slug}" already exists in the candidate list.`);
        return;
      }
      // Every freshly imported candidate starts the tracking workflow at
      // "Gathering" -- matches the Tracking > Status select's own option
      // value below, overriding whatever the pasted JSON happened to carry
      // (if anything) rather than only filling it in when absent.
      const importedRecord = { ...record, tracking_status: "Gathering" };

      // Password generation happens HERE, at import time -- not lazily on
      // view -- via POST /api/local/passwords (get-or-create: an existing
      // row for this product_name is returned unchanged), persisted to the
      // `passwords` document immediately, independent of whether this
      // candidate itself is ever saved. Non-blocking: a failure here
      // shouldn't stop the import, just leave the Password field blank; a
      // value can then be entered through PasswordField (its PUT creates
      // the row).
      try {
        const res = await fetch("/api/local/passwords", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ product_name: record.product_name, vendor_name: record.vendor_name }),
        });
        if (res.ok) {
          const { record: passwordRecord } = (await res.json()) as { record: PasswordRecord };
          setPasswordRecords((prev) =>
            prev.some((p) => p.product_name === passwordRecord.product_name) ? prev : [...prev, passwordRecord]
          );
        }
      } catch {
        // Degrades to a blank Password field -- see the comment above.
      }

      updateProducts((prev) => [...prev, importedRecord].sort((a, b) => a.product_name.localeCompare(b.product_name)));
      setStatusMessage(`Imported "${importedRecord.product_name}" into the candidate list (not yet saved to disk).`);
      // selected/listing (the viewer below) are derived from activeSlug, not
      // from `products` state -- without this, the import lands in
      // `products` (which is why Save Candidate works) but the viewer keeps
      // showing whatever record was already selected. A real router.push
      // here would fix that too, EXCEPT [slug]/page.tsx's Server Component
      // re-reads getCandidates() from disk on every navigation to a new
      // slug, and this record isn't there yet -- it would render that
      // page's own "Record not found" instead of the review view. Updating
      // just the address bar (not Next's router) keeps this component
      // mounted with its in-memory `products` intact.
      setActiveSlug(record.slug);
      window.history.pushState(null, "", `/editor/candidates/${record.slug}`);
    },
    [products, setStatusMessage, updateProducts]
  );
  const handleImportModalClosed = useCallback(() => {
    setIsImportModalOpen(false);
    // No local button to refocus anymore -- the trigger now lives in
    // IntegratedListPanel.tsx's sidebar footer (Phase 4.14). Browser
    // default focus-on-close applies instead.
  }, []);

  const handleBulkImportModalClosed = useCallback(() => {
    setIsBulkImportModalOpen(false);
    // ImportCandidatesModal returns focus to the footer button itself.
  }, []);
  const handleAppSheetPushModalClosed = useCallback(() => setIsAppSheetPushModalOpen(false), []);
  // The import was written server-side in one transaction, so local state
  // is reloaded from the server (products, etag, passwords) and the
  // server-fed list panel is refreshed. No navigation.
  const handleBulkImported = useCallback(
    async (body: CandidateImportAppliedBody) => {
      try {
        const doc = await fetchDocument("/api/local/candidate");
        setProducts(doc.products);
        setEtag(doc.etag);
      } catch (err) {
        setSaveError(
          `The import succeeded, but reloading candidates failed (${err instanceof Error ? err.message : String(err)}). Reload the page.`
        );
      }
      try {
        const res = await fetch("/api/local/passwords");
        if (!res.ok) throw new Error(`GET failed with ${res.status}`);
        const passwordsBody = (await res.json()) as { passwords?: PasswordRecord[] };
        setPasswordRecords(Array.isArray(passwordsBody.passwords) ? passwordsBody.passwords : []);
        setPasswordsLoaded(true);
      } catch {
        // Same degradation as the mount-time passwords effect: the field
        // keeps its previous state rather than showing an error.
      }
      router.refresh();

      const names = body.imported.map((r) => r.product_name);
      const shown = names.slice(0, 5).join(", ");
      const more = names.length > 5 ? ` and ${names.length - 5} more` : "";
      setStatusMessage(`Imported ${names.length} ${names.length === 1 ? "candidate" : "candidates"}: ${shown}${more}.`);
    },
    [router, setSaveError, setStatusMessage]
  );
  const handleDeleteModalClosed = useCallback(() => {
    setIsDeleteModalOpen(false);
    deleteCandidateButtonRef.current?.focus();
  }, []);

  const postDocument = useCallback(
    async (
      kind: "candidate" | "added",
      records: PublishedProductRecord[],
      version: number,
      docMeta: SnapshotMeta,
      ifMatch: string
    ): Promise<string | null> => {
      const res = await fetch(`/api/local/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "If-Match": ifMatch },
        body: JSON.stringify({ $schema_version: version, $meta: docMeta, products: records }),
      });

      if (res.status === 412) {
        setSaveError("Save failed because the data was changed on a different tab or by another user. Reload the page and re-apply your edits.");
        return null;
      }
      if (res.status === 400) {
        const errorBody = await res.json().catch(() => null);
        setSaveError(`Save failed: ${errorBody?.error ?? "the server rejected this data."}`);
        return null;
      }
      if (!res.ok) {
        setSaveError(`Save failed: unexpected server response (${res.status}).`);
        return null;
      }
      const result = (await res.json()) as { etag?: string };
      return res.headers.get("ETag") ?? result.etag ?? null;
    },
    [setSaveError]
  );

  const handleSaveToServer = useCallback(
    (recordsToSave?: PublishedProductRecord[]) => {
      const productsToSave = recordsToSave ?? products;
      if (!etag || schemaVersion === null || meta === null) {
        setSaveError("Cannot save: candidate snapshot metadata was not loaded.");
        return;
      }
      setSaveError("");
      setStatusMessage("Saving…");
      startSaveTransition(async () => {
        const newEtag = await postDocument("candidate", productsToSave, schemaVersion, meta, etag);
        if (newEtag !== null) {
          setEtag(newEtag);
          setIsDirty(false);
          setSaveError("");
          setStatusMessage(`Saved ${productsToSave.length} candidate records to disk.`);
          router.refresh();
        }
      });
    },
    [products, etag, schemaVersion, meta, postDocument, router, setSaveError, setStatusMessage]
  );

  const handlePromoteToAdded = useCallback(() => {
    if (!selected || !etag || schemaVersion === null || meta === null) return;

    const promotedRecord = { ...selected };
    delete promotedRecord.tracking_priority;
    delete promotedRecord.tracking_status;
    delete promotedRecord.tracking_gatherer;
    delete promotedRecord.tracking_reviewer;

    const newSourceArray = products.filter((p) => p.slug !== selected.slug);

    startSaveTransition(async () => {
      let destDoc;
      try {
        destDoc = await fetchDocument("/api/local/added");
      } catch {
        setSaveError("Save failed: could not reach the local write API for added.json.");
        return;
      }
      if (!destDoc.etag || destDoc.schemaVersion === null || destDoc.meta === null) {
        setSaveError("Cannot promote: added.json snapshot metadata was not loaded.");
        return;
      }
      const newDestArray = [promotedRecord, ...destDoc.products];
      const destEtag = await postDocument("added", newDestArray, destDoc.schemaVersion, destDoc.meta, destDoc.etag);
      if (destEtag === null) return;

      const sourceEtag = await postDocument("candidate", newSourceArray, schemaVersion, meta, etag);
      if (sourceEtag === null) return;

      setIsDirty(false);
      router.refresh();

      // Delay navigation to allow router.refresh() to clear the server cache
      // -- see VendorEditor.tsx's saveToServer for the same pattern. Without
      // this, the sidebar list on the route we're navigating to can render
      // from a stale cache, same class of race as handleSaveToServer above
      // never hits (it never navigates away in the same tick).
      setTimeout(() => {
        router.push("/editor/candidates");
      }, 100);
    });
  }, [selected, products, etag, schemaVersion, meta, postDocument, router, setSaveError]);

  const handleDeleteConfirm = useCallback(() => {
    if (!selected || !etag || schemaVersion === null || meta === null) return;
    const newArray = products.filter((p) => p.slug !== selected.slug);
    setSaveError("");
    setStatusMessage("Saving…");
    startSaveTransition(async () => {
      const newEtag = await postDocument("candidate", newArray, schemaVersion, meta, etag);
      if (newEtag !== null) {
        setIsDirty(false);
        router.refresh();

        // Delay navigation to allow router.refresh() to clear the server
        // cache -- see VendorEditor.tsx's saveToServer for the same pattern.
        setTimeout(() => {
          router.push("/editor/candidates");
        }, 100);
      }
    });
  }, [selected, products, etag, schemaVersion, meta, postDocument, router, setSaveError, setStatusMessage]);

  if (!selected) return null;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-end justify-between">
        <h1 className="text-2xl font-bold text-gray-900 whitespace-nowrap shrink-0">Candidate Products Editor</h1>
      </header>

      <div className="w-full rounded-md border border-gray-300 bg-white mb-2">
        <div className="flex items-center rounded-t-md bg-gray-50 px-4 py-2.5 text-xs font-bold uppercase text-gray-500 border-b border-gray-300">Tracking</div>
        <div className="flex flex-wrap items-center gap-3 p-4">
          <label className="flex flex-col items-start gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Priority
            <select
              value={selected.tracking_priority ?? ""}
              onChange={(e) => updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, tracking_priority: e.target.value || null } : p)))}
              className="rounded border border-gray-300 bg-white px-2 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">set priority</option>
              <option value="Low">Low</option>
              <option value="Medium">Medium</option>
              <option value="High">High</option>
            </select>
          </label>

          <label className="flex flex-col items-start gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Status
            <select
              value={selected.tracking_status ?? ""}
              onChange={(e) => updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, tracking_status: e.target.value || null } : p)))}
              className="rounded border border-gray-300 bg-white px-2 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">set status</option>
              <option value="Gathering">Gathering</option>
              <option value="Needs Review">Needs Review</option>
              <option value="Discussion">Discussion</option>
              <option value="Ready for Site">Ready for Site</option>
            </select>
          </label>

          <label className="flex flex-col items-start gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Gatherer
            <select
              value={selected.tracking_gatherer ?? ""}
              onChange={(e) => updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, tracking_gatherer: e.target.value || null } : p)))}
              className="rounded border border-gray-300 bg-white px-2 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">set gatherer</option>
              {RESEARCHER_NAMES.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col items-start gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Reviewer
            <select
              value={selected.tracking_reviewer ?? ""}
              onChange={(e) => updateProducts((prev) => prev.map((p) => (p.slug === activeSlug ? { ...p, tracking_reviewer: e.target.value || null } : p)))}
              className="rounded border border-gray-300 bg-white px-2 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">set reviewer</option>
              {RESEARCHER_NAMES.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>

          {/* Editable vendor-review password -- see PasswordField.tsx. The
              key includes product_name, so a record switch via activeSlug
              (handleImport) remounts it, and passwordsLoaded, so it
              re-initializes from the stored value once the fetch resolves. */}
          <PasswordField
            key={`${selected.product_name}:${passwordsLoaded}`}
            productName={selected.product_name}
            vendorName={selected.vendor_name}
            storedPassword={password?.password ?? ""}
            editable={passwordsLoaded}
            onSaved={(record) =>
              setPasswordRecords((prev) =>
                prev.some((p) => p.product_name === record.product_name)
                  ? prev.map((p) => (p.product_name === record.product_name ? record : p))
                  : [...prev, record]
              )
            }
          />

          <div className="ml-auto">
            <button
              type="button"
              onClick={handlePromoteToAdded}
              disabled={isSaving}
              className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              Added to Site
            </button>
          </div>
        </div>
      </div>

      <div className="w-full rounded-md border border-gray-300 bg-white mb-2">
        <div className="flex items-center rounded-t-md bg-gray-50 px-4 py-2.5 text-xs font-bold uppercase text-gray-500 border-b border-gray-300">Edit</div>
        <div className="flex flex-wrap items-center gap-3 p-4">
          <button type="button" ref={editHeaderButtonRef} onClick={() => setIsHeaderEditorOpen(true)} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
            Header
          </button>
          <button type="button" ref={editVendorResourcesButtonRef} onClick={() => setIsVendorResourcesEditorOpen(true)} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
            Vendor Resources
          </button>
          <button type="button" ref={editOtherResourcesButtonRef} onClick={() => setIsOtherResourcesEditorOpen(true)} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
            Other Resources
          </button>
          <button type="button" ref={editSupportButtonRef} onClick={() => setIsSupportEditorOpen(true)} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
            Support
          </button>
          <button type="button" ref={editAcrButtonRef} onClick={() => setIsAcrEditorOpen(true)} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
            ACR
          </button>
          <button
            type="button"
            ref={codeButtonRef}
            onClick={() => setIsCodeModalOpen(true)}
            aria-label="Code"
            className="rounded border border-gray-300 bg-white p-2 text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <Image src="/code.svg" alt="" width={18} height={18} className="h-4 w-4" />
          </button>
          <div className="ml-auto flex gap-3">
            <button type="button" onClick={() => handleSaveToServer()} disabled={isSaving} className="rounded border border-transparent bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-emerald-500">
              {isSaving ? "Saving…" : "Save candidate"}
            </button>
            <button type="button" ref={deleteCandidateButtonRef} onClick={() => setIsDeleteModalOpen(true)} className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500">
              Delete Candidate
            </button>
          </div>
        </div>
      </div>

      <section aria-label="Visual preview" className="rounded border border-gray-200 bg-gray-50 p-4">
        {listing ? (
          <div className="w-full bg-white shadow-sm border border-gray-200 rounded-lg overflow-hidden">
            <ListingCard listing={listing} />
          </div>
        ) : null}
      </section>

      {isHeaderEditorOpen ? (
        <PublishedHeaderEditor key={selected.slug} record={selected} onSave={handleHeaderSave} onClose={handleHeaderEditorClosed} />
      ) : null}
      {isVendorResourcesEditorOpen ? (
        <PublishedVendorResourcesEditor key={selected.slug} record={selected} onSave={handleVendorResourcesSave} onClose={handleVendorResourcesEditorClosed} />
      ) : null}
      {isOtherResourcesEditorOpen ? (
        <PublishedOtherResourcesEditor key={selected.slug} record={selected} onSave={handleOtherResourcesSave} onClose={handleOtherResourcesEditorClosed} />
      ) : null}
      {isSupportEditorOpen ? (
        <PublishedSupportEditor key={selected.slug} record={selected} onSave={handleSupportSave} onClose={handleSupportEditorClosed} />
      ) : null}
      {isAcrEditorOpen ? (
        <PublishedAcrEditor key={selected.slug} record={selected} onSave={handleAcrSave} onClose={handleAcrEditorClosed} />
      ) : null}
      {isImportModalOpen ? <ImportJsonModal onImport={handleImport} onClose={handleImportModalClosed} /> : null}
      <ImportCandidatesModal
        isOpen={isBulkImportModalOpen}
        onClose={handleBulkImportModalClosed}
        onImported={(importedBody) => void handleBulkImported(importedBody)}
      />
      <AppSheetPushModal isOpen={isAppSheetPushModalOpen} onClose={handleAppSheetPushModalClosed} />
      {isDeleteModalOpen ? <DeleteCandidateModal onConfirm={handleDeleteConfirm} onClose={handleDeleteModalClosed} /> : null}
      {isCodeModalOpen ? <CodeViewModal code={codeHtml} onClose={handleCodeModalClosed} /> : null}
    </div>
  );
}
