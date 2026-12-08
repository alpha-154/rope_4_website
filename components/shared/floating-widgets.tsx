"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRight,
  Compass,
  Megaphone,
  MessageCircle,
  Sparkles,
  X,
} from "lucide-react";
import { publicApiClient } from "@/lib/axios";
import { InquiryDialog } from "./inquiry-dialog";

/** Shape returned by GET /public/popovers (backend Popover entity). */
interface PublicPopover {
  _id: string;
  type: "modal" | "banner" | "side-tab" | "help-bubble";
  title: string;
  body: string;
  cta?: { label?: string; url?: string };
  image?: string;
  pageTargeting?: string;
  triggerDelay?: number;
  displayFrequency?: "always" | "once_per_session" | "once";
  isActive?: boolean;
}

const SEEN_PREFIX = "rope4_popover_seen_";

/** Section key for the current route, matching the admin's targeting keys. */
function pageKey(pathname: string) {
  if (pathname === "/") return "home";
  if (pathname.startsWith("/programs") || pathname.startsWith("/category"))
    return "programs";
  if (pathname.startsWith("/store") || pathname.startsWith("/checkout"))
    return "shop";
  return pathname.split("/")[1] || "home";
}

/** pageTargeting is free text: "all", a key ("home"), a path ("/about") or a comma list. */
function targetsPage(targeting: string | undefined, pathname: string) {
  const targets = (targeting || "all")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (targets.length === 0) return true;
  const key = pageKey(pathname);
  return targets.some((t) => {
    if (t === "all" || t === "*") return true;
    if (t.startsWith("/"))
      return t === "/"
        ? pathname === "/"
        : pathname === t || pathname.startsWith(`${t}/`);
    return t === key;
  });
}

function storageFor(freq: PublicPopover["displayFrequency"]) {
  try {
    if (freq === "once") return window.localStorage;
    if (freq === "once_per_session") return window.sessionStorage;
  } catch {
    // Storage blocked (private mode etc.): fall through to "always"
  }
  return null;
}

function wasSeen(p: PublicPopover) {
  try {
    return storageFor(p.displayFrequency)?.getItem(SEEN_PREFIX + p._id) === "1";
  } catch {
    return false;
  }
}

function markSeen(p: PublicPopover) {
  try {
    storageFor(p.displayFrequency)?.setItem(SEEN_PREFIX + p._id, "1");
  } catch {
    // ignore
  }
}

/** CTA: internal/external link when a URL is set, otherwise opens the inquiry dialog. */
function PopoverCta({
  popover,
  onAction,
  onInquiry,
  className,
}: {
  popover: PublicPopover;
  onAction: () => void;
  onInquiry: () => void;
  className: string;
}) {
  const label = popover.cta?.label?.trim();
  const url = popover.cta?.url?.trim();
  if (!label) return null;
  const content = (
    <>
      {label}
      <ArrowRight className="h-3.5 w-3.5" />
    </>
  );
  if (!url) {
    return (
      <button
        type="button"
        onClick={() => {
          onAction();
          onInquiry();
        }}
        className={className}
      >
        {content}
      </button>
    );
  }
  if (/^https?:\/\//i.test(url)) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onAction}
        className={className}
      >
        {content}
      </a>
    );
  }
  return (
    <Link href={url} onClick={onAction} className={className}>
      {content}
    </Link>
  );
}

const ctaPrimary =
  "inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90";

export function FloatingWidgets() {
  const pathname = usePathname() || "/";
  const [isInquiryOpen, setIsInquiryOpen] = useState(false);
  const [popovers, setPopovers] = useState<PublicPopover[]>([]);
  const [scheduled, setScheduled] = useState<PublicPopover[]>([]);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const [sideTabOpen, setSideTabOpen] = useState(true);

  // Fetch once; the backend already filters by isActive and start/end date.
  useEffect(() => {
    let isMounted = true;
    publicApiClient
      .get("/public/popovers")
      .then((res) => {
        if (isMounted) setPopovers((res.data?.data ?? []) as PublicPopover[]);
      })
      .catch(() => {
        // Popovers are optional; fail silently
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // On each page: pick the newest eligible popover of each type (API returns
  // newest first), then reveal each one after its trigger delay. Eligibility
  // (incl. the once/once-per-session check) is decided here, once per page,
  // so marking a popover as seen doesn't hide it while it is on screen.
  useEffect(() => {
    const eligible = (["modal", "banner", "side-tab", "help-bubble"] as const)
      .map((type) =>
        popovers.find(
          (p) =>
            p.type === type &&
            p.isActive !== false &&
            targetsPage(p.pageTargeting, pathname) &&
            !wasSeen(p)
        )
      )
      .filter((p): p is PublicPopover => !!p);

    setScheduled(eligible);
    setVisible({});
    setSideTabOpen(true);
    const timers = eligible.map((p) =>
      window.setTimeout(
        () => {
          setVisible((v) => ({ ...v, [p._id]: true }));
          markSeen(p);
        },
        Math.max(0, Number(p.triggerDelay) || 0) * 1000
      )
    );
    return () => timers.forEach(window.clearTimeout);
  }, [popovers, pathname]);

  const dismiss = (p: PublicPopover) =>
    setDismissed((d) => ({ ...d, [p._id]: true }));
  const shown = (type: PublicPopover["type"]) =>
    scheduled.find(
      (p) => p.type === type && visible[p._id] && !dismissed[p._id]
    );

  const modal = shown("modal");
  const banner = shown("banner");
  const sideTab = shown("side-tab");
  const bubble = shown("help-bubble");
  const openInquiry = () => setIsInquiryOpen(true);

  // Escape closes the modal
  const modalId = modal?._id;
  useEffect(() => {
    if (!modalId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDismissed((d) => ({ ...d, [modalId]: true }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalId]);

  return (
    <>
      {/* Floating Bottom Action Buttons */}
      <div className="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-3 pointer-events-auto">
        {/* Help bubble (CMS popover) sits above the Plan Your Trek pill */}
        {bubble && (
          <div className="relative w-72 max-w-[calc(100vw-3rem)] rounded-2xl rounded-br-sm border border-border bg-white p-4 pr-8 text-left shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-300">
            <button
              type="button"
              onClick={() => dismiss(bubble)}
              aria-label="Close message"
              className="absolute right-2 top-2 rounded-full p-1 text-muted-foreground hover:bg-muted"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <p className="text-sm font-bold text-foreground">{bubble.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {bubble.body}
            </p>
            <PopoverCta
              popover={bubble}
              onAction={() => dismiss(bubble)}
              onInquiry={openInquiry}
              className="mt-2.5 inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
            />
          </div>
        )}

        {/* Quick Inquiry CTA Pill */}
        <button
          onClick={() => setIsInquiryOpen(true)}
          className="flex items-center gap-2.5 px-4 py-3 rounded-full bg-primary text-primary-foreground font-semibold text-sm shadow-xl hover:bg-primary/95 hover:scale-105 active:scale-95 transition-all border border-emerald-700/30 group"
          title="Plan your expedition"
        >
          <div className="h-6 w-6 rounded-full bg-white/20 flex items-center justify-center text-white group-hover:rotate-45 transition-transform">
            <Compass className="h-4 w-4" />
          </div>
          <span className="hidden sm:inline">Plan Your Trek</span>
          <span className="sm:hidden">Inquire</span>
        </button>
      </div>

      {/* Floating Bottom Left Hotline / WhatsApp */}
      <div className="fixed bottom-6 left-6 z-40 pointer-events-auto">
        <a
          href="https://wa.me/8801700000000"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 px-3.5 py-2.5 rounded-full bg-emerald-900/90 hover:bg-emerald-800 text-white text-xs font-semibold shadow-lg backdrop-blur-md border border-emerald-700/40 hover:scale-105 transition-all"
        >
          <div className="h-5 w-5 rounded-full bg-emerald-500 flex items-center justify-center text-white">
            <MessageCircle className="h-3 w-3" />
          </div>
          <span className="hidden md:inline">24/7 Adventure Support</span>
        </a>
      </div>

      {/* Banner (CMS popover): floating notice strip below the header */}
      {banner && (
        <div
          role="status"
          className="fixed inset-x-4 top-32 z-40 mx-auto flex max-w-3xl flex-col gap-3 rounded-2xl border border-emerald-700/40 bg-emerald-950/95 p-4 pr-10 text-white shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-4 duration-300 sm:flex-row sm:items-center"
        >
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
              <Megaphone className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold">{banner.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-emerald-50/80">
                {banner.body}
              </p>
            </div>
          </div>
          <PopoverCta
            popover={banner}
            onAction={() => dismiss(banner)}
            onInquiry={openInquiry}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg bg-white px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-50 sm:self-auto"
          />
          <button
            type="button"
            onClick={() => dismiss(banner)}
            aria-label="Dismiss notice"
            className="absolute right-2.5 top-2.5 rounded-full p-1 text-emerald-100/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Side tab (CMS popover): collapsible card on the right edge */}
      {sideTab && (
        <div className="fixed right-0 top-1/2 z-40 -translate-y-1/2 animate-in fade-in slide-in-from-right-4 duration-300">
          {sideTabOpen ? (
            <div className="relative mr-3 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border bg-white text-left shadow-2xl">
              {sideTab.image && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={sideTab.image}
                  alt=""
                  className="h-28 w-full object-cover"
                />
              )}
              <button
                type="button"
                onClick={() => setSideTabOpen(false)}
                aria-label="Collapse"
                className="absolute right-2 top-2 rounded-full bg-white/90 p-1 text-muted-foreground shadow-sm hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <div className="space-y-2 p-4">
                <p className="text-sm font-bold text-foreground">
                  {sideTab.title}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {sideTab.body}
                </p>
                <PopoverCta
                  popover={sideTab}
                  onAction={() => setSideTabOpen(false)}
                  onInquiry={openInquiry}
                  className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSideTabOpen(true)}
              className="flex items-center gap-1.5 rounded-l-xl bg-primary px-2 py-3 text-xs font-bold text-primary-foreground shadow-lg [writing-mode:vertical-rl] hover:bg-primary/90"
            >
              <Sparkles className="h-3.5 w-3.5 rotate-90" />
              {sideTab.title}
            </button>
          )}
        </div>
      )}

      {/* Modal (CMS popover) */}
      {modal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget) dismiss(modal);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cms-popover-title"
            className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-border text-center"
          >
            <button
              type="button"
              onClick={() => dismiss(modal)}
              aria-label="Close"
              className="absolute right-3.5 top-3.5 z-10 p-1 rounded-full bg-white/90 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>

            {modal.image ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={modal.image}
                alt=""
                className="h-44 w-full object-cover"
              />
            ) : (
              <div className="pt-6">
                <div className="h-12 w-12 rounded-2xl bg-primary/10 text-primary mx-auto flex items-center justify-center">
                  <Sparkles className="h-6 w-6" />
                </div>
              </div>
            )}

            <div className="space-y-4 p-6">
              <div>
                <h3
                  id="cms-popover-title"
                  className="text-xl font-bold text-foreground"
                >
                  {modal.title}
                </h3>
                <p className="text-sm text-muted-foreground mt-1.5 leading-relaxed">
                  {modal.body}
                </p>
              </div>

              <div className="pt-1 flex flex-col sm:flex-row gap-2">
                <PopoverCta
                  popover={modal}
                  onAction={() => dismiss(modal)}
                  onInquiry={openInquiry}
                  className={`flex-1 ${ctaPrimary}`}
                />
                <button
                  type="button"
                  onClick={() => dismiss(modal)}
                  className="py-2.5 px-4 rounded-xl bg-muted text-muted-foreground font-semibold text-sm hover:bg-muted/80 transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Inquiry Dialog Modal */}
      <InquiryDialog open={isInquiryOpen} onOpenChange={setIsInquiryOpen} />
    </>
  );
}
