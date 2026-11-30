import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, Download, Heart, Lock, LockOpen, MapPin, Music, Pause, Pencil, Play, Send, TriangleAlert, X } from "lucide-react"

import { useGalleryAuth } from "@/context/GalleryAuthContext"
import { MATTE_GOLD } from "@/features/gallery/gilded"
import type { GalleryMember } from "@/features/gallery/types"
import { Masthead } from "@/pages/photos/GalleryChrome"
import { rsvpService, type MomentAnswer, type PartyMember, type RsvpResponse } from "@/services/rsvp.service"
import { isTodo, type Day, type Moment } from "./content"
import {
  findGuest, loadGuestIdsWithSequences, useGreetingName, loadProgramme, loadWeddingGuests, visibleDays, weddingTable,
  type Programme, type WeddingGuest,
} from "./guest-programme"
import { frenchTitle, joinList, useContent, type Content } from "./i18n"
import { LangSwitch } from "./lang-switch"
import { INVITATION_ROUTES } from "./paths"
import { PinNumber, PlacesMap } from "./places-map"
import { hasPin } from "./places-map-data"
import { Carte, Fleuron, FlowerCluster, Picto, Polaroid, REVEAL_ALL, RecordPlayer, Reveal, Ribbon, Rings } from "./decor"
import { PAPER_STYLE, TABLE_STYLE, iconForMoment, pictoForTravel, type PictoName } from "./decor-styles"

/**
 * 5. Invitation complète : une seule page qu'on fait défiler, avec une barre de navigation collée en haut
 * (la rubrique en cours est soulignée, un clic y mène directement, « Répondre » toujours visible).
 * Le texte vient de ./content.ts. Le programme est personnalisé : chaque invité ne voit que les moments
 * auxquels il est convié (./guest-programme.ts) ; un administrateur peut prévisualiser la page d'un invité.
 */

/**
 * Onglets de la page (un seul affiché à la fois, pour éviter un long défilement). L'adresse suit l'onglet (#programme…).
 *   invitation (par défaut) · mot · programme · pratique (lieux + venir & se loger) ·
 *   ambiance (ambiance & tenues + cortège) · questions (FAQ + liste de mariage) ·
 *   reponse (formulaire + mot de remerciement)
 */
/** Rubriques (ancres #id des sections). */
type SectionId = "invitation" | "mot" | "programme" | "lieux" | "musique" | "ambiance" | "cortege" | "venir" | "liste" | "faq" | "reponse"

type TabId = "invitation" | "mot" | "programme" | "pratique" | "ambiance" | "questions" | "reponse"
/** Onglets de la barre (Répondre à part : bouton or à droite). */
const TABS: Exclude<TabId, "reponse">[] = ["invitation", "mot", "programme", "pratique", "ambiance", "questions"]
const ALL_TABS: TabId[] = [...TABS, "reponse"]

/** Onglet qui contient une rubrique ou un élément (#lieux, #faq, #lieu-eglise…) ; null : inconnu. */
function tabOf(target: string): TabId | null {
  if ((ALL_TABS as string[]).includes(target)) return target as TabId
  if (target === "lieux" || target === "venir" || target.startsWith("lieu-")) return "pratique"
  if (target === "cortege" || target === "musique") return "ambiance"
  if (target === "faq" || target === "liste") return "questions"
  return null
}

/** Ouvre l'onglet d'une rubrique ou d'un élément puis y fait défiler (liens internes de la page). */
const GoContext = createContext<(target: string) => void>(() => {})
const useGo = () => useContext(GoContext)

/** Haut du contenu des onglets (cible du défilement quand on change d'onglet). */
const TAB_TOP = "contenu"

const NAV_HEIGHT = 56
const button = "inline-block border px-8 py-3 text-xs uppercase tracking-[0.24em] transition-colors hover:bg-[#a8844f]! hover:text-white! disabled:opacity-40"
const buttonStyle = { borderColor: MATTE_GOLD, color: MATTE_GOLD, background: "transparent", borderRadius: "var(--p-radius)" }
const heading = { fontFamily: "var(--p-heading)" }
const muted = { color: "var(--p-muted)" }

/** Texte du contenu : « À compléter… » s'affiche en italique grisé. */
function T({ children, className = "" }: { children: string; className?: string }) {
  if (isTodo(children)) return <span className={`italic ${className}`} style={{ color: "#b3aca2" }}>{children}</span>
  // **texte** = en gras (ex. « pense au **covoiturage** »).
  const parts = children.split(/\*\*(.+?)\*\*/g)
  return <span className={className}>{parts.map((p, i) => (i % 2 ? <strong key={i} className="font-semibold">{p}</strong> : p))}</span>
}

function scrollToId(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - NAV_HEIGHT + 1, behavior: reduce ? "auto" : "smooth" })
}

export function DetailsScreen({ member }: { member: GalleryMember }) {
  const { CORTEGE } = useContent()
  const view = useGuestView(member)
  // Programme pas encore préparé (aucune séquence cochée) ou invitation non retrouvée (compte non relié à un invité) :
  // aucun moment, ni lieux ni ambiance, pas de formulaire — seulement un message.
  const pending = view.mode === "pending" || view.mode === "unknown"
  // Réponse enregistrée « non » : le mot de remerciement passe au conditionnel.
  const [declined, setDeclined] = useState(false)

  // Onglet affiché : celui de l'adresse (#programme, #lieux…), sinon l'invitation.
  const [tab, setTab] = useState<TabId>(() => tabOf(window.location.hash.slice(1)) ?? "invitation")
  // Élément vers lequel défiler une fois l'onglet affiché.
  const [scrollTo, setScrollTo] = useState<{ id: string } | null>(() => {
    const id = window.location.hash.slice(1)
    return id && id !== "invitation" ? { id: (ALL_TABS as string[]).includes(id) ? TAB_TOP : id } : null
  })
  const go = useCallback((target: string) => {
    const next = tabOf(target)
    if (next) {
      setTab(next)
      try { history.replaceState(history.state, "", `#${next}`) } catch { /* adresse inchangée */ }
    }
    setScrollTo({ id: next && next === target ? TAB_TOP : target })
  }, [])
  useEffect(() => {
    if (!scrollTo) return
    // Une image après le rendu de l'onglet (sa hauteur est connue), sans attendre les images.
    const frame = requestAnimationFrame(() => scrollToId(scrollTo.id))
    return () => cancelAnimationFrame(frame)
  }, [scrollTo, tab])

  // PDF (administrateur) : tous les onglets pendant l'impression.
  const [printAll, setPrintAll] = useState(false)
  useEffect(() => {
    const on = () => setPrintAll(true)
    const off = () => setPrintAll(false)
    window.addEventListener(REVEAL_ALL, on)
    window.addEventListener("afterprint", off)
    return () => { window.removeEventListener(REVEAL_ALL, on); window.removeEventListener("afterprint", off) }
  }, [])

  // Programme pas encore préparé : pas d'onglet Ambiance (sauf cortège) ; un onglet masqué ramène à l'invitation.
  const hiddenTabs: TabId[] = pending && !CORTEGE.show ? ["ambiance"] : []
  const current = hiddenTabs.includes(tab) ? "invitation" : tab
  const show = (t: TabId) => printAll || current === t

  return (
    <GoContext.Provider value={go}>
    <div className="min-h-svh overflow-x-clip print:[print-color-adjust:exact]" style={{ ...TABLE_STYLE, color: "#2e2a25" }}>
      <Hero member={member} />
      {member.role === "admin" && <PreviewBar view={view} />}
      <Nav active={current} hidden={hiddenTabs} />
      <main>
        <div id={TAB_TOP} />
        {show("invitation") && <>
          <InvitationSection hidden={hiddenTabs} />
          <InvitationPhoto />
        </>}
        {show("mot") && <OurWordSection />}
        {show("programme") && <ProgrammeSection view={view} />}
        {show("pratique") && <>
          {!pending && <PlacesSection days={view.days} />}
          <TravelSection days={view.days} />
        </>}
        {show("ambiance") && <>
          <MusicSection />
          {!pending && <AmbianceSection days={view.days} />}
          {CORTEGE.show && <CortegeSection />}
        </>}
        {show("questions") && <>
          <FaqSection />
          <GiftsSection />
        </>}
        {/* Onglet Répondre : formulaire (gardé monté, masqué hors de l'onglet, pour connaître une réponse « non »
            et ne pas perdre une saisie en cours) puis mot de remerciement. Formulaire absent du PDF. */}
        <div className={current === "reponse" ? "print:hidden" : "hidden"}>
          {pending ? <RsvpPending unknown={view.mode === "unknown"} /> : <RsvpSection member={member} days={view.days} guestId={view.guestId} onDeclined={setDeclined} />}
        </div>
        {show("reponse") && <ThanksSection declined={declined && !pending} />}
      </main>
      <Footer />
    </div>
    </GoContext.Provider>
  )
}

// ── Programme de l'invité ─────────────────────────────────────────────────────

type GuestView = {
  loading: boolean
  /**
   * all : tous les moments · some : une partie · unknown : invité non retrouvé (moments ouverts à tous) ·
   * pending : invité retrouvé mais aucune séquence cochée (Invités › Séquences) → programme « en préparation ».
   */
  mode: "all" | "some" | "unknown" | "pending"
  days: Day[]
  /** Invité de la liste du mariage auquel rattacher la réponse. */
  guestId: string | null
  /** Aperçu administrateur. */
  guests: WeddingGuest[]
  previewable: Set<string>
  previewId: string
  setPreviewId: (id: string) => void
}

/** Comptes qui voient tout le programme, quelles que soient leurs séquences (en minuscules). */
const FULL_PROGRAMME_EMAILS = ["niscoise.j@gmail.com"]

function useGuestView(member: GalleryMember): GuestView {
  const { DAYS } = useContent()
  const isAdmin = member.role === "admin"
  const [guests, setGuests] = useState<WeddingGuest[] | null>(null)
  const [previewable, setPreviewable] = useState<Set<string>>(new Set())
  // Aperçu demandé depuis l'appli (Invités › Invitation en ligne › « Voir sa page ») : ?apercu=<id invité>.
  const [previewId, setPreviewId] = useState(() => (isAdmin ? new URLSearchParams(window.location.search).get("apercu") ?? "" : ""))
  const [loaded, setLoaded] = useState<{ id: string; programme: Programme | null } | null>(null)

  useEffect(() => {
    let alive = true
    loadWeddingGuests()
      .then((g) => { if (alive) setGuests(g) })
      .catch((e) => { console.error("[invitation] invités", e); if (alive) setGuests([]) })
    if (isAdmin) void loadGuestIdsWithSequences().then((ids) => { if (alive) setPreviewable(ids) }).catch(() => {})
    return () => { alive = false }
  }, [isAdmin])

  const self = useMemo(() => (guests ? findGuest(guests, member) : null), [guests, member])
  const target = isAdmin ? (guests?.find((g) => g.id === previewId) ?? null) : self

  useEffect(() => {
    if (!guests || !target) return
    let alive = true
    loadProgramme(target)
      .then((programme) => { if (alive) setLoaded({ id: target.id, programme }) })
      .catch((e) => { console.error("[invitation] programme", e); if (alive) setLoaded({ id: target.id, programme: null }) })
    return () => { alive = false }
  }, [guests, target])

  const base = { guestId: self?.id ?? member.guest_id ?? null, guests: guests ?? [], previewable, previewId, setPreviewId }
  // Invitation non retrouvée : aucun moment affiché, seulement un message (on ne devine pas son programme).
  const unknown = { ...base, loading: false, mode: "unknown" as const, days: [] }
  if (!guests) return { ...base, loading: true, mode: "some", days: [] }
  if (isAdmin && !previewId) return { ...base, loading: false, mode: "all", days: visibleDays(null, false, DAYS) }
  if (!isAdmin && FULL_PROGRAMME_EMAILS.includes(member.email.trim().toLowerCase()))
    return { ...base, loading: false, mode: "all", days: visibleDays(null, false, DAYS) }
  if (!target) return unknown
  if (loaded?.id !== target.id) return { ...base, loading: true, mode: "some", days: [] }
  const programme = loaded.programme
  if (programme?.status !== "found") return unknown
  // Invité bien retrouvé mais sans séquence : on ne devine pas son programme (pas de repli sur les moments ouverts).
  if (programme.sequenceIds.size === 0) return { ...base, loading: false, mode: "pending", days: [] }
  const days = visibleDays(programme.sequenceIds, false, DAYS)
  const count = days.reduce((n, d) => n + d.moments.length, 0)
  const total = DAYS.reduce((n, d) => n + d.moments.length, 0)
  return { ...base, loading: false, mode: count === total ? "all" : "some", days }
}

/** Administrateur : voir la page telle qu'un invité la verra. */
function PreviewBar({ view }: { view: GuestView }) {
  const { UI } = useContent()
  const options = view.guests
    .filter((g) => view.previewable.has(g.id))
    .map((g) => ({ id: g.id, name: `${g.first_name ?? ""} ${g.last_name ?? ""}`.trim() }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"))
  const [busy, setBusy] = useState(false)
  const guestName = options.find((o) => o.id === view.previewId)?.name
  const pdf = async () => {
    setBusy(true)
    try { await printInvitation(guestName ? `Invitation Jordan & Sarah - ${guestName}` : "Invitation Jordan & Sarah") } finally { setBusy(false) }
  }
  return (
    <div className="border-t px-6 py-3 text-xs print:hidden" style={{ borderColor: "var(--p-line)", background: "#faf8f4" }}>
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <label className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span className="uppercase tracking-[0.16em]" style={muted}>{UI.preview.label}</span>
          <select value={view.previewId} onChange={(e) => view.setPreviewId(e.target.value)}
            className="max-w-full border bg-white px-2 py-1.5 text-sm" style={{ borderColor: "#d8d2c8", borderRadius: "var(--p-radius)" }}>
            <option value="">{UI.preview.all}</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        {/* PDF de la page telle qu'affichée (programme de l'aperçu choisi) : impression du navigateur → « Enregistrer au format PDF ». */}
        <button type="button" onClick={() => void pdf()} disabled={busy}
          className="inline-flex items-center gap-1.5 border bg-white px-3 py-1.5 text-sm transition-colors hover:bg-[#f3eee6] disabled:opacity-50"
          style={{ borderColor: MATTE_GOLD, color: MATTE_GOLD, borderRadius: "var(--p-radius)" }}>
          <Download className="size-4" aria-hidden />{busy ? UI.preview.pdfBusy : UI.preview.pdf}
        </button>
      </div>
    </div>
  )
}

/**
 * Impression de la page (le navigateur propose « Enregistrer au format PDF ») : images différées chargées
 * d'abord (sinon absentes du PDF), titre du document = nom de fichier proposé.
 */
async function printInvitation(fileName: string) {
  // Tous les onglets et tous les éléments animés affichés d'abord, puis une image le temps du rendu.
  window.dispatchEvent(new Event(REVEAL_ALL))
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  const images = [...document.images]
  for (const img of images) if (img.loading === "lazy") img.loading = "eager"
  await Promise.all(images.map((img) => img.complete ? null : new Promise<void>((done) => {
    img.addEventListener("load", () => done(), { once: true })
    img.addEventListener("error", () => done(), { once: true })
    setTimeout(done, 8000)
  })))
  const title = document.title
  document.title = fileName
  window.addEventListener("afterprint", () => { document.title = title }, { once: true })
  window.print()
}

// ── En-tête et navigation ─────────────────────────────────────────────────────

const HERO_PHOTO = "/sj-invitation/details-fond.webp"
/** Téléphone (moins de 640 px) : recadrage vertical sur les mains et les verres (pas un visage coupé sur deux). */
const HERO_PHOTO_MOBILE = "/sj-invitation/details-fond-mobile.webp"
const HERO_SHADOW = "0 1px 12px rgba(0,0,0,.4)"

function Hero({ member }: { member: GalleryMember }) {
  const { UI } = useContent()
  const greeting = useGreetingName(member)
  return (
    // Photo des mariés en fond (public/sj-invitation/details-fond.webp, tirée de S&J397.jpg) sous un voile sombre :
    // textes en blanc, comme sur l'accueil.
    <header className="relative isolate flex min-h-svh flex-col items-center justify-center overflow-hidden px-6 py-12 text-center text-white">
      <picture>
        <source media="(max-width: 639px)" srcSet={HERO_PHOTO_MOBILE} />
        <img src={HERO_PHOTO} alt="" aria-hidden className="absolute inset-0 -z-10 size-full object-cover" />
      </picture>
      <LangSwitch tone="light" className="absolute right-4 top-4 print:hidden" />
      <div aria-hidden className="absolute inset-0 -z-10"
        style={{ background: "linear-gradient(180deg, rgba(20,16,12,.55) 0%, rgba(20,16,12,.45) 50%, rgba(20,16,12,.65) 100%)" }} />
      {/* Même nom qu'avant (capitales espacées, « & » entre deux filets), passé en blanc sur la photo. */}
      <div className="[&_h1_span]:text-white!" style={{ "--p-gold": "#fff", textShadow: HERO_SHADOW } as React.CSSProperties}>
        <Masthead subtitle={UI.subtitle} gilded />
      </div>
      {/* Phrase d'accueil mise en avant : grande italique (police des titres), entre deux filets. */}
      <div aria-hidden className="mx-auto mt-8 h-px w-16 bg-white/70" />
      <p className="mt-6 max-w-2xl text-2xl italic leading-snug text-white sm:text-3xl"
        style={{ fontFamily: "var(--p-heading)", textShadow: HERO_SHADOW }}>
        {UI.hero.intro(greeting)}
      </p>
      <div aria-hidden className="mx-auto mt-6 h-px w-16 bg-white/70" />
      {/* Flèche animée : invite à faire défiler la page (un clic descend à l'onglet affiché). */}
      <button type="button" onClick={() => scrollToId(TAB_TOP)} aria-label={UI.hero.scroll}
        className="absolute bottom-8 left-1/2 -translate-x-1/2 rounded-full p-2 text-white/90 transition-colors hover:text-white print:hidden"
        style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,.5))" }}>
        <ChevronDown className="size-9 motion-safe:animate-bounce" strokeWidth={1.5} />
      </button>
    </header>
  )
}

function Nav({ active, hidden }: { active: TabId; hidden: TabId[] }) {
  const { UI } = useContent()
  const go = useGo()
  const NAV = TABS.filter((t) => !hidden.includes(t)).map((id) => ({ id, label: UI.nav[id] }))
  const listRef = useRef<HTMLDivElement>(null)

  // Sur téléphone, la barre défile horizontalement : on garde le lien actif visible.
  useEffect(() => {
    const list = listRef.current
    const link = list?.querySelector<HTMLElement>(`[data-id="${active}"]`)
    if (!list || !link) return
    const left = link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2
    list.scrollTo({ left, behavior: "smooth" })
  }, [active])

  return (
    <nav aria-label={UI.nav.aria} className="sticky top-0 z-30 border-y backdrop-blur print:hidden"
      style={{ height: NAV_HEIGHT, background: "rgba(255,255,255,.92)", borderColor: "var(--p-line)" }}>
      <div className="mx-auto flex h-full max-w-5xl items-center gap-3 pl-2 pr-3 sm:px-6">
        <div ref={listRef} className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {NAV.map((n) => (
            <a key={n.id} href={`#${n.id}`} data-id={n.id}
              onClick={(e) => { e.preventDefault(); go(n.id) }}
              aria-current={active === n.id ? "page" : undefined}
              className="shrink-0 whitespace-nowrap border-b px-2.5 py-1 text-[11px] uppercase tracking-[0.16em] transition-colors"
              style={{ borderColor: active === n.id ? MATTE_GOLD : "transparent", color: active === n.id ? MATTE_GOLD : "var(--p-muted)" }}>
              {n.label}
            </a>
          ))}
        </div>
        <a href="#reponse" onClick={(e) => { e.preventDefault(); go("reponse") }}
          className="shrink-0 px-3 py-2 text-[11px] uppercase tracking-[0.16em] text-white transition-opacity hover:opacity-90"
          style={{ background: MATTE_GOLD, borderRadius: "var(--p-radius)", boxShadow: active === "reponse" ? `0 0 0 2px #fff, 0 0 0 3px ${MATTE_GOLD}` : undefined }}
          aria-current={active === "reponse" ? "page" : undefined}>
          {UI.nav.reply}
        </a>
        <LangSwitch className="hidden shrink-0 sm:flex" />
      </div>
    </nav>
  )
}

// ── Gabarit de rubrique ───────────────────────────────────────────────────────

/**
 * Une rubrique = une carte posée sur la table (papier, ombre portée), qui apparaît en descendant.
 * picto : pictogramme doré au-dessus du titre · decor : ornements placés autour de la carte (fleurs, ruban…)
 * · carte : carte de faire-part aux coins échancrés au lieu de la feuille simple.
 */
function Section({ id, eyebrow, title, children, narrow = false, width, picto, decor, carte = false }: {
  id: SectionId; eyebrow?: string; title: string; children: React.ReactNode; narrow?: boolean
  /** Largeur maximale (classe max-w-*) ; remplace celle de narrow. */
  width?: string
  picto?: PictoName; decor?: React.ReactNode; carte?: boolean
}) {
  const body = (
    <div className="px-6 py-12 sm:px-12 sm:py-16">
      <div className="mb-10 text-center sm:mb-12">
        {picto && <Picto name={picto} className="mb-4 h-11 gap-1" />}
        {eyebrow && <p className="text-[10px] uppercase tracking-[0.35em]" style={{ color: MATTE_GOLD }}>{eyebrow}</p>}
        <h2 id={`${id}-title`} className="mt-3 text-4xl font-light sm:text-5xl" style={heading}>{title}</h2>
        <Fleuron className="mt-5" />
      </div>
      {children}
    </div>
  )
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="px-4 py-8 sm:px-6 sm:py-12" style={{ scrollMarginTop: NAV_HEIGHT }}>
      <div className={`relative mx-auto ${width ?? (narrow ? "max-w-2xl" : "max-w-4xl")}`}>
        <Reveal>
          {carte ? <Carte>{body}</Carte> : (
            <div style={{ ...PAPER_STYLE, backgroundColor: PAPER_STYLE.backgroundColor }}>{body}</div>
          )}
        </Reveal>
        {decor}
      </div>
    </section>
  )
}

/** Ornement autour d'une carte : positionné en absolu, apparaît un peu après la carte. */
function Deco({ className, children, delay = 300, from = "zoom" }: {
  className: string; children: React.ReactNode; delay?: number; from?: "zoom" | "left" | "right" | "up"
}) {
  return <Reveal from={from} delay={delay} className={`pointer-events-none absolute z-10 ${className}`}>{children}</Reveal>
}

// ── 1. Invitation ─────────────────────────────────────────────────────────────

/** Pictogramme de chaque onglet dans le guide de l'invitation. */
const GUIDE_ICON = { mot: Heart, programme: CalendarDays, pratique: MapPin, ambiance: Music, questions: CircleHelp, reponse: Send }

function InvitationSection({ hidden }: { hidden: TabId[] }) {
  const { INVITATION, UI } = useContent()
  const go = useGo()
  // Onglets présentés sous le texte (sauf l'invitation elle-même et les onglets masqués).
  const guide = (["mot", "programme", "pratique", "ambiance", "questions", "reponse"] as const)
    .filter((id) => !hidden.includes(id))
    .map((id) => ({ id, label: id === "reponse" ? UI.nav.reply : UI.nav[id], text: INVITATION.guide.tabs[id] }))
  return (
    <Section id="invitation" eyebrow={UI.sections.invitation.eyebrow} title={UI.sections.invitation.title} carte decor={
      <>
        <Deco className="-right-8 -top-10 w-36 sm:-right-24 sm:-top-14 sm:w-52"><FlowerCluster kind="couronne" className="w-full" /></Deco>
        {/* Alliances posées en bas à gauche de la carte. */}
        <Deco className="-bottom-8 -left-4 w-24 sm:-bottom-10 sm:-left-16 sm:w-32" from="left"><Rings className="w-full -rotate-12" /></Deco>
      </>
    }>
      <div className="text-center" style={heading}>
        {/* Parents de Jordan « et » ceux de Sarah (même ordre que « Jordan & Sarah ») : côte à côte à partir de 640 px,
            l'un sous l'autre sur téléphone, « et » en italique doré entre les deux. */}
        <div className="grid items-center gap-x-10 gap-y-4 text-base sm:grid-cols-[1fr_auto_1fr] sm:text-xl">
          <ul className="space-y-1">{INVITATION.groomParents.map((p) => <li key={p} className="whitespace-nowrap"><T>{p}</T></li>)}</ul>
          <p className="text-lg italic sm:text-2xl" style={{ color: MATTE_GOLD }}>{UI.common.and}</p>
          <ul className="space-y-1">{INVITATION.brideParents.map((p) => <li key={p} className="whitespace-nowrap"><T>{p}</T></li>)}</ul>
        </div>
        <p className="mt-8 text-lg italic sm:text-xl">{INVITATION.announce}</p>
        {/* Capitales fines espacées, même police que la couverture, or mat de la carte.
            Téléphone : prénoms empilés, « & » italique entre deux filets ; à partir de 640 px : « Jordan & Sarah » sur une ligne. */}
        <p className="my-8 flex flex-col items-center text-4xl font-light uppercase leading-none sm:text-5xl"
          style={{ fontFamily: "var(--p-names-font, var(--p-heading))", color: MATTE_GOLD }}>
          <span className="sm:hidden" style={{ letterSpacing: "0.22em", paddingLeft: "0.22em" }}>Jordan</span>
          <span aria-hidden className="my-3 flex items-center gap-3.5 normal-case sm:hidden">
            <span className="h-px w-10 bg-current opacity-55" />
            <span className="text-[0.45em] italic tracking-normal">&amp;</span>
            <span className="h-px w-10 bg-current opacity-55" />
          </span>
          <span className="sr-only sm:hidden">&amp;</span>
          <span className="sm:hidden" style={{ letterSpacing: "0.22em", paddingLeft: "0.22em" }}>Sarah</span>
          <span className="hidden sm:inline" style={{ letterSpacing: "0.22em", paddingLeft: "0.22em" }}>Jordan &amp; Sarah</span>
        </p>
        <p className="text-lg sm:text-xl"><T>{INVITATION.date}</T></p>
        <Fleuron className="my-8" />
        <p className="mx-auto max-w-xl text-lg leading-relaxed sm:text-xl"><T>{INVITATION.context}</T></p>
        {/* Guide des onglets (beaucoup d'invités sur téléphone ne voient pas le menu) :
            chaque nom est un lien qui ouvre l'onglet, en haut de son contenu. */}
        <div className="mx-auto mt-10 max-w-md print:hidden">
          <p className="text-base italic sm:text-lg">{INVITATION.guide.intro}</p>
          {/* Une carte par onglet : pastille dorée, nom en capitales fines, description en italique, chevron. */}
          <ul className="mt-5 overflow-hidden rounded-2xl border text-left"
            style={{ borderColor: `${MATTE_GOLD}55`, background: "rgba(255,255,255,0.45)" }}>
            {guide.map(({ id, label, text }, i) => {
              const Icon = GUIDE_ICON[id]
              const reply = id === "reponse"
              return (
                <li key={id} style={i > 0 ? { borderTop: `1px solid ${MATTE_GOLD}33` } : undefined}>
                  <button type="button" onClick={() => go(id)}
                    className="group flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-white/60 sm:gap-4 sm:px-5"
                    style={reply ? { background: `${MATTE_GOLD}14` } : undefined}>
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full border"
                      style={reply
                        ? { background: MATTE_GOLD, borderColor: MATTE_GOLD, color: "#fff" }
                        : { borderColor: `${MATTE_GOLD}80`, color: MATTE_GOLD }}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm uppercase tracking-[0.14em] sm:text-[15px]" style={{ color: MATTE_GOLD }}>{label}</span>
                      <span className="mt-0.5 block text-[15px] italic leading-snug opacity-80 sm:text-base"><T>{text}</T></span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 opacity-40 transition-transform group-hover:translate-x-0.5 group-hover:opacity-70" aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </Section>
  )
}

/**
 * Sous le faire-part : grand polaroïd des mariés (photo SJ-0434 de la galerie, recadrée dans
 * public/sj-invitation/polaroid-invitation.webp), légèrement penché, qui apparaît en zoom.
 */
const INVITATION_PHOTO = "/sj-invitation/polaroid-invitation.webp"

function InvitationPhoto() {
  return (
    <section aria-hidden className="px-4 pb-4 pt-10 sm:pt-14">
      <Reveal from="zoom" className="mx-auto w-[82%] max-w-md sm:max-w-lg">
        <Polaroid src={INVITATION_PHOTO} rotate={-2.5} />
      </Reveal>
    </section>
  )
}

// ── 2. Un mot de nous ─────────────────────────────────────────────────────────

type PolaroidPhoto = { src: string; rotate: number; caption?: string }

/** Polaroïds sous « Un mot de nous » (photos des mariés 1 et 6, recadrées dans public/sj-invitation/). */
const polaroidsMot = (c: Content["UI"]["polaroids"]): [PolaroidPhoto, PolaroidPhoto] => [
  { src: "/sj-invitation/polaroid-1.webp", rotate: -6, caption: c.first },
  { src: "/sj-invitation/polaroid-2.webp", rotate: 5, caption: c.mexico },
]

/** Polaroïds plus bas, dans « Liste de mariage » (photos 4 et 5). */
const polaroidsListe = (c: Content["UI"]["polaroids"]): [PolaroidPhoto, PolaroidPhoto] => [
  { src: "/sj-invitation/polaroid-3.webp", rotate: -4, caption: c.reunion },
  { src: "/sj-invitation/polaroid-4.webp", rotate: 6, caption: c.us },
]

/** Deux polaroïds qui se chevauchent légèrement, le second un peu plus bas ; ils arrivent de chaque côté. */
function PolaroidPair({ photos }: { photos: [PolaroidPhoto, PolaroidPhoto] }) {
  const [a, b] = photos
  return (
    <div className="mx-auto mt-12 flex max-w-md justify-center">
      <Reveal from="left" delay={150} className="relative z-10 w-1/2">
        <Polaroid src={a.src} rotate={a.rotate} caption={a.caption} className="translate-x-3" />
      </Reveal>
      <Reveal from="right" delay={350} className="w-1/2">
        <Polaroid src={b.src} rotate={b.rotate} caption={b.caption} className="-translate-x-3 translate-y-4" />
      </Reveal>
    </div>
  )
}

function OurWordSection() {
  const { OUR_WORD, UI } = useContent()
  return (
    <Section id="mot" eyebrow={UI.sections.mot.eyebrow} title={UI.sections.mot.title} width="max-w-8xl" picto="coeurs">
      <div className="space-y-5 text-center text-xl leading-relaxed sm:text-2xl" style={heading}>
        {OUR_WORD.paragraphs.map((p) => <p key={p}><T>{p}</T></p>)}
        <p className="pt-4 text-2xl italic" style={{ color: MATTE_GOLD }}>{OUR_WORD.signature}</p>
      </div>
      <PolaroidPair photos={polaroidsMot(UI.polaroids)} />
    </Section>
  )
}

// ── 3. Programme ──────────────────────────────────────────────────────────────

function ProgrammeSection({ view }: { view: GuestView }) {
  const { PLACES, PROGRAMME, UI } = useContent()
  const go = useGo()
  const placeName = (id: string) => PLACES.find((p) => p.id === id)?.name ?? ""
  const { days, mode, loading } = view
  // Numéro de chaque moment (I, II…), dans l'ordre du programme de l'invité.
  const number = useMemo(() => new Map(days.flatMap((d) => d.moments).map((m, i) => [m.sequenceId, i + 1])), [days])
  const count = number.size
  const hasLimited = days.some((d) => d.moments.some((m) => m.limited))
  const title = mode === "all" ? PROGRAMME.titleAll : count ? PROGRAMME.titleSome.replace("{n}", UI.momentsInWords(count)) : UI.sections.programme.title
  const eyebrow = days.length > 1 ? UI.programme.days[days.length] ?? String(days.length) : days[0]?.label ?? UI.sections.programme.eyebrow
  return (
    <Section id="programme" eyebrow={eyebrow} title={loading ? UI.sections.programme.loadingTitle : title} decor={
      <Deco className="-bottom-10 -right-8 w-32 sm:-right-20 sm:w-48"><FlowerCluster kind="arums" className="w-full" /></Deco>
    }>
      {loading ? (
        <p className="text-center text-sm" style={muted} role="status">{UI.sections.programme.loading}</p>
      ) : mode === "pending" || mode === "unknown" ? (
        <p className="mx-auto max-w-xl text-center text-lg leading-relaxed" style={heading}><T>{mode === "unknown" ? PROGRAMME.unknownNote : PROGRAMME.pending}</T></p>
      ) : (
        <>
          <p className="mx-auto max-w-xl text-center text-sm leading-relaxed" style={muted}>
            <T>{mode === "all" ? PROGRAMME.introAll : PROGRAMME.introSome}</T>
          </p>
          {hasLimited && (
            <p className="mx-auto mt-4 flex max-w-xl items-start justify-center gap-2 text-center text-xs leading-relaxed" style={muted}>
              <LimitedBadge /><T>{PROGRAMME.limitedNote}</T>
            </p>
          )}
          <div className="mt-12 space-y-14">
            {days.map((day) => (
              <div key={day.date}>
                {/* Jour : bien visible (grand titre doré, filet en dessous) pour repérer d'un coup d'œil le découpage. */}
                <h3 className="mb-8 border-b pb-3 text-center text-3xl sm:text-left sm:text-4xl"
                  style={{ ...heading, color: MATTE_GOLD, borderColor: MATTE_GOLD }}>{day.label}</h3>
                <ol className="space-y-8">
                  {day.moments.map((m) => (
                    <li key={m.sequenceId} className="grid gap-x-8 gap-y-1 sm:grid-cols-[9rem_1fr]">
                      <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
                        <img src={iconForMoment(frenchTitle(m.sequenceId) || m.title)} alt="" aria-hidden loading="lazy" decoding="async" className="size-16 shrink-0 object-contain sm:size-20" />
                        <p className="text-sm sm:text-right" style={muted}><T>{m.time}</T></p>
                      </div>
                      <div>
                        <h4 className="text-2xl" style={heading}>
                          <span className="mr-2 text-base italic" style={{ color: MATTE_GOLD }}>{toRoman(number.get(m.sequenceId) ?? 0)}.</span>{m.title}
                          {m.limited && <LimitedBadge className="ml-3 align-middle" />}
                        </h4>
                        <p className="mt-1 text-sm leading-relaxed" style={muted}><T>{m.text}</T></p>
                        {m.warning && (
                          <p className="mt-2"><NoticePill>{m.warning}</NoticePill></p>
                        )}
                        <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                          {placeName(m.placeId) && (
                            <a href={`#lieu-${m.placeId}`} onClick={(e) => { e.preventDefault(); go(`lieu-${m.placeId}`) }}
                              className="inline-flex items-center gap-1 underline-offset-4 hover:underline" style={{ color: MATTE_GOLD }}>
                              <MapPin className="size-3.5" aria-hidden /><T>{placeName(m.placeId)}</T>
                            </a>
                          )}
                          {m.dressCode && <span style={muted}>{UI.programme.dress} <T>{m.dressCode}</T></span>}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </>
      )}
    </Section>
  )
}

/** Pastille d'avertissement (moment sous réserve, lieu pas encore connu…). */
function NoticePill({ children }: { children: string }) {
  return (
    <span className="inline-flex items-start gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-left text-xs font-medium text-amber-800">
      <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" /><T>{children}</T>
    </span>
  )
}

function LimitedBadge({ className = "" }: { className?: string }) {
  const { UI } = useContent()
  return (
    <span className={`inline-block shrink-0 whitespace-nowrap border px-2 py-0.5 font-sans text-[9.5px] uppercase tracking-[0.16em] ${className}`}
      style={{ borderColor: MATTE_GOLD, color: MATTE_GOLD, borderRadius: "var(--p-radius)" }}>
      {UI.programme.limited}
    </span>
  )
}

function toRoman(n: number): string {
  return ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"][n] ?? String(n)
}

// ── 4. Lieux ──────────────────────────────────────────────────────────────────

/** Adresse pas encore connue (« Lieu communiqué prochainement » / « Location to be announced »). */
const isPending = (address: string) => /prochainement|to be announced/i.test(address)

function PlacesSection({ days }: { days: Day[] }) {
  const { PLACES, UI } = useContent()
  // Seuls les lieux des moments de l'invité, dans l'ordre du programme.
  const places = PLACES.filter((p) => days.some((d) => d.moments.some((m) => m.placeId === p.id)))
  // Numéro de chaque lieu présent sur le plan (dans l'ordre du programme).
  const number = new Map(places.filter((p) => hasPin(p.id)).map((p, i) => [p.id, i + 1]))
  return (
    <Section id="lieux" eyebrow={UI.sections.lieux.eyebrow} title={UI.sections.lieux.title} picto="pin">
      <PlacesMap placeIds={places.map((p) => p.id)} number={number} labels={UI.mapLabels} ariaLabel={UI.places.mapAria} />
      <div className="grid gap-x-12 gap-y-10 sm:grid-cols-2">
        {places.map((place) => {
          const moments = days.flatMap((d) => d.moments.filter((m) => m.placeId === place.id).map((m) => ({ day: d.label, ...m })))
          return (
            <article key={place.id} id={`lieu-${place.id}`} className="text-center sm:text-left"
              style={{ scrollMarginTop: NAV_HEIGHT + 16 }}>
              <h3 className="text-2xl" style={heading}>{number.has(place.id) && <PinNumber n={number.get(place.id)!} />}<T>{place.name}</T></h3>
              {isPending(place.address)
                ? <p className="mt-2"><NoticePill>{place.address}</NoticePill></p>
                : <p className="mt-2 text-sm" style={muted}><T>{place.address}</T></p>}
              {place.access && <p className="mt-2 text-sm" style={muted}><T>{place.access}</T></p>}
              <ul className="mt-5 space-y-2 border-t pt-4 text-sm" style={{ borderColor: "var(--p-line)" }}>
                {moments.map((m) => (
                  <li key={m.sequenceId} className="flex flex-wrap justify-center gap-x-2 sm:justify-start">
                    <span style={{ color: MATTE_GOLD }}>{m.day}</span>
                    <span style={muted}>·</span>
                    <T>{m.time}</T>
                    <span style={muted}>·</span>
                    <span>{m.title}</span>
                  </li>
                ))}
              </ul>
              {!isTodo(place.address) && !isPending(place.address) && (
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name}, ${place.address}`)}`}
                  target="_blank" rel="noreferrer" className={`${button} mt-6 px-5! py-2!`} style={buttonStyle}>
                  {UI.places.directions}
                </a>
              )}
            </article>
          )
        })}
      </div>
    </Section>
  )
}

// ── 4 bis. Ambiance & tenues ──────────────────────────────────────────────────

/**
 * Notre ambiance (onglet Ambiance, avant « Comment s'habiller ? ») : tourne-disque bien droit et bouton
 * Écouter / Mettre en pause (public/sj-invitation/ambiance.aac, en boucle). Un clic sur le tourne-disque
 * fait de même. Quitter l'onglet ou la page coupe la musique.
 */
function MusicSection() {
  const { UI } = useContent()
  const M = UI.music
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [broken, setBroken] = useState(false)
  useEffect(() => () => { audio.current?.pause(); audio.current = null }, [])

  function toggle() {
    if (broken) return
    if (!audio.current) {
      const a = new Audio(UI.ambiance.song)
      a.loop = true
      a.onplay = () => setPlaying(true)
      a.onpause = () => setPlaying(false)
      a.onerror = () => { setBroken(true); setPlaying(false) }
      audio.current = a
    }
    const a = audio.current
    if (a.paused) void a.play().catch(() => setBroken(true))
    else a.pause()
  }

  const label = playing ? M.pause : M.play
  return (
    <Section id="musique" eyebrow={M.eyebrow} title={M.title} narrow>
      <div className="flex flex-col items-center gap-8 sm:flex-row sm:justify-center sm:gap-12">
        <button type="button" onClick={toggle} disabled={broken} aria-label={label} aria-pressed={playing}
          className="w-44 shrink-0 cursor-pointer transition-transform hover:scale-[1.03] disabled:cursor-default disabled:hover:scale-100 sm:w-56">
          <RecordPlayer className="w-full" caption={UI.ambiance.record} playing={playing} />
        </button>
        <div className="max-w-xs text-center sm:text-left">
          <p className="text-lg leading-relaxed sm:text-xl" style={heading}><T>{M.text}</T></p>
          {broken ? (
            <p className="mt-6 text-sm italic" style={muted}>{M.broken}</p>
          ) : (
            <button type="button" onClick={toggle} aria-pressed={playing}
              className={`${button} mt-6 inline-flex items-center gap-2 print:hidden`}
              style={{ ...buttonStyle, background: MATTE_GOLD, color: "#fff" }}>
              {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}{label}
            </button>
          )}
        </div>
      </div>
    </Section>
  )
}

function AmbianceSection({ days }: { days: Day[] }) {
  const { AMBIANCE, UI } = useContent()
  // Jours où l'invité est convié ; le texte ne cite que ses moments (« Pour le pique-nique, … »).
  const byDate = new Map(days.map((d) => [d.date, d]))
  const shown = AMBIANCE.days.flatMap((a) => {
    const day = byDate.get(a.date)
    if (!day) return []
    const names = day.moments.map((m) => a.moments?.[m.sequenceId]).filter((x): x is string => !!x)
    const list = joinList(names, UI.common.and)
    if (a.text.includes("{moments}") && !list) return []
    return [{ ...a, label: day.label, text: a.text.replace("{moments}", list) }]
  })
  const tenue = (name: string) => `/sj-invitation/tenue-${name}.webp`
  return (
    <Section id="ambiance" eyebrow={UI.sections.ambiance.eyebrow} title={UI.sections.ambiance.title} width="max-w-8xl" picto="robe">
      <div className="mx-auto max-w-2xl space-y-3 text-center">
        <p className="text-xl leading-relaxed sm:text-2xl" style={heading}><T>{AMBIANCE.intro}</T></p>
        <p className="text-base leading-relaxed sm:text-lg" style={muted}><T>{AMBIANCE.why}</T></p>
      </div>
      <Fleuron className="my-10" />
      {/* Lignes centrées : un jour seul (ou un nombre impair) ne reste pas calé à gauche. */}
      <div className="flex flex-wrap justify-center gap-x-8 gap-y-12">
        {shown.map((a, k) => {
          const wide = a.tenues.length > 2
          return (
            <Reveal key={a.date} delay={k * 120} className={`flex flex-col items-center text-center ${wide ? "w-full" : "w-full sm:w-[calc(50%-1rem)] lg:w-[calc(33.333%-1.5rem)]"}`}>
              <p className="text-[11px] uppercase tracking-[0.3em]" style={{ color: MATTE_GOLD }}>{a.label}</p>
              <h3 className="mt-1 text-3xl sm:text-4xl" style={heading}>{a.mood}</h3>
              <div className={wide ? "mt-6 flex w-full max-w-5xl flex-wrap justify-center gap-2 sm:gap-4" : "mt-6 flex justify-center gap-2"}>
                {a.tenues.map((t) => (
                  <img key={t} src={tenue(t)} alt="" aria-hidden loading="lazy" decoding="async"
                    className={wide ? "aspect-square w-[22%] object-contain lg:w-[12%]" : "size-36 object-contain sm:size-44"} />
                ))}
              </div>
              <p className={`mt-5 text-base leading-relaxed sm:text-lg ${wide ? "max-w-3xl" : "max-w-sm"}`} style={heading}><T>{a.text}</T></p>
              {a.note && <p className="mt-3 text-sm italic" style={{ color: MATTE_GOLD }}><T>{a.note}</T></p>}
            </Reveal>
          )
        })}
      </div>
    </Section>
  )
}

// ── 5. Cortège ────────────────────────────────────────────────────────────────

function CortegeSection() {
  const { CORTEGE, UI } = useContent()
  return (
    <Section id="cortege" eyebrow={UI.sections.cortege.eyebrow} title={UI.sections.cortege.title} picto="coeurs">
      <p className="mx-auto mb-12 max-w-xl text-center text-sm leading-relaxed" style={muted}><T>{CORTEGE.intro}</T></p>
      <div className="grid gap-10 text-center sm:grid-cols-2">
        {CORTEGE.groups.map((g) => (
          <div key={g.title}>
            <h3 className="text-[11px] uppercase tracking-[0.3em]" style={{ color: MATTE_GOLD }}>{g.title}</h3>
            <ul className="mt-4 space-y-2">
              {g.people.map((p, i) => (
                <li key={i}>
                  <p className="text-xl" style={heading}><T>{p.name}</T></p>
                  {p.role && <p className="text-xs" style={muted}>{p.role}</p>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  )
}

// ── 6. Venir & se loger ───────────────────────────────────────────────────────

function TravelSection({ days }: { days: Day[] }) {
  const { TRAVEL, UI } = useContent()
  // Lieux où l'invité est convié : chaque hébergement ne cite que ceux-là.
  const placeIds = new Set(days.flatMap((d) => d.moments.map((m) => m.placeId)))
  const stayText = (s: (typeof TRAVEL.stays)[number]) => {
    const names = Object.entries(s.places).filter(([id]) => placeIds.has(id)).map(([, n]) => n)
    if (!names.length) return s.fallback
    return s.details.replace("{lieux}", joinList(names, UI.common.and))
  }
  return (
    <Section id="venir" eyebrow={UI.sections.venir.eyebrow} title={UI.sections.venir.title}>
      <div className="grid gap-8 sm:grid-cols-3">
        {TRAVEL.getting.map((g) => (
          <div key={g.title} className="text-center">
            <Picto name={pictoForTravel(g.title)} className="mb-3 h-11 gap-1" />
            <h3 className="text-2xl" style={heading}>{g.title}</h3>
            <p className="mt-2 text-sm leading-relaxed" style={muted}><T>{g.text}</T></p>
          </div>
        ))}
      </div>
      <div className="mt-16 text-center"><Picto name="hotel" className="h-11 gap-1" /></div>
      <h3 className="mb-6 mt-3 border-b pb-3 text-center text-[11px] uppercase tracking-[0.3em]"
        style={{ color: MATTE_GOLD, borderColor: "var(--p-line)" }}>{UI.travel.stay}</h3>
      <ul className="grid gap-6 sm:grid-cols-2">
        {TRAVEL.stays.map((s) => (
          <li key={s.name}>
            <p className="text-xl" style={heading}><T>{s.name}</T></p>
            <p className="mt-1 text-sm leading-relaxed" style={muted}><T>{stayText(s)}</T></p>
            {s.url && <a href={s.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs underline" style={{ color: MATTE_GOLD }}>{UI.travel.book}</a>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

// ── 7. Liste de mariage ───────────────────────────────────────────────────────

function GiftsSection() {
  const { GIFTS, UI } = useContent()
  return (
    <Section id="liste" eyebrow={UI.sections.liste.eyebrow} title={UI.sections.liste.title} narrow picto="cadeau">
      <p className="text-center text-lg leading-relaxed sm:text-xl" style={heading}><T>{GIFTS.text}</T></p>
      {GIFTS.url && (
        <p className="mt-8 text-center">
          <a href={GIFTS.url} target="_blank" rel="noreferrer" className={button} style={buttonStyle}>{GIFTS.label}</a>
        </p>
      )}
      <PolaroidPair photos={polaroidsListe(UI.polaroids)} />
    </Section>
  )
}

// ── 8. FAQ ────────────────────────────────────────────────────────────────────

function FaqSection() {
  const { FAQ, UI } = useContent()
  return (
    <Section id="faq" eyebrow={UI.sections.faq.eyebrow} title={UI.sections.faq.title} narrow picto="question">
      <div className="border-t" style={{ borderColor: "var(--p-line)" }}>
        {FAQ.map((f) => (
          <details key={f.q} className="group border-b" style={{ borderColor: "var(--p-line)" }}>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-left text-xl [&::-webkit-details-marker]:hidden" style={heading}>
              {f.q}
              <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" style={{ color: MATTE_GOLD }} aria-hidden />
            </summary>
            <p className="pb-5 text-sm leading-relaxed" style={muted}><T>{f.a}</T></p>
          </details>
        ))}
      </div>
    </Section>
  )
}

// ── 9. Votre réponse (RSVP) ───────────────────────────────────────────────────


const field = "w-full border-0 border-b bg-transparent py-2.5 text-base focus:outline-none"
const fieldStyle = { borderColor: "#d8d2c8", borderRadius: 0 }

const RSVP_TABLE = weddingTable("rsvp_responses")

type Presence = "yes" | "no" | "unsure"
type Answers = Record<string, MomentAnswer | null>
type Person = { key: string; firstName: string; lastName: string; under10: boolean; moments: Answers; hasDiet: boolean; diet: string }
type StepId = "presence" | "moments" | "party" | "word"

const ANSWER_ORDER: MomentAnswer[] = ["yes", "no", "unsure"]
const toAttendance = { yes: "yes", no: "no", unsure: "probably" } as const
const fromAttendance = (a: string): Presence => (a === "no" || a === "probably-not" ? "no" : a === "probably" ? "unsure" : "yes")
const newKey = () => Math.random().toString(36).slice(2)

/**
 * Formulaire de réponse, étape par étape :
 *   1. Ta présence (nom, oui / non / je ne sais pas encore) ;
 *   2. Tes moments : oui / non / je ne sais pas encore pour chacun (si l'invité est convié à plusieurs) ;
 *   3. Qui vient avec toi : personnes ajoutées une à une (prénom, nom, moins de 10 ans, présence par moment),
 *      avec le compteur de personnes ;
 *   4. Un petit mot (restrictions alimentaires, message), puis envoi.
 * Une réponse « non » passe directement à l'étape 4.
 */
function RsvpSection({ member, days: programmeDays, guestId, onDeclined }: {
  member: GalleryMember; days: Day[]; guestId: string | null; onDeclined: (declined: boolean) => void
}) {
  const { RSVP, UI } = useContent()
  const E = UI.rsvp.errors
  const moments = programmeDays.flatMap((d) => d.moments.map((m) => ({ ...m, day: d.label, date: d.date })))
  const askMoments = moments.length > 1

  const [previous, setPrevious] = useState<RsvpResponse | null>(null)
  // Dernière réponse « non » : signalée à la page (mot de remerciement adapté).
  useEffect(() => { onDeclined(!!previous && fromAttendance(previous.attendance) === "no") }, [previous, onDeclined])
  const [editing, setEditing] = useState(true)
  // Haut du formulaire (ou de la réponse enregistrée) : on y revient après un changement d'étape ou l'envoi.
  const topRef = useRef<HTMLDivElement>(null)
  const scrollPending = useRef(false)
  const [step, setStep] = useState(0)
  // Prénom puis NOM DE FAMILLE en capitales (comme sur le faire-part).
  const accountFirst = member.first_name?.trim() ?? ""
  const accountLast = member.last_name?.trim().toLocaleUpperCase("fr-FR") ?? ""
  const [firstName, setFirstName] = useState(accountFirst)
  const [lastName, setLastName] = useState(accountLast)
  // Nom repris du compte : verrouillé par défaut (cadenas pour le modifier) ; libre s'il est inconnu.
  const [nameLocked, setNameLocked] = useState(accountFirst !== "" && accountLast !== "")
  const nameRef = useRef<HTMLInputElement>(null)
  const [presence, setPresence] = useState<Presence | null>(null)
  const [mine, setMine] = useState<Answers>({})
  const [others, setOthers] = useState<Person[]>([])
  // Restrictions alimentaires de la personne qui répond (celles des autres sont dans others).
  const [hasDiet, setHasDiet] = useState(false)
  const [dietary, setDietary] = useState("")
  const [message, setMessage] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const steps: StepId[] = presence === "no" ? ["presence", "word"] : ["presence", ...(askMoments ? ["moments" as const] : []), "party", "word"]
  const current = steps[Math.min(step, steps.length - 1)]
  const isLast = step >= steps.length - 1
  const count = 1 + others.length

  // Réponse déjà envoyée par cet invité : on l'affiche et on pré-remplit le formulaire pour la modifier.
  useEffect(() => {
    if (!guestId) return
    let alive = true
    void rsvpService.latestForGuest(guestId, RSVP_TABLE).then((r) => {
      if (!alive || !r) return
      setPrevious(r)
      setEditing(false)
      fill(r)
    })
    return () => { alive = false }
    // Recharger seulement quand l'invité change (fill ne fait que remplir le formulaire).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestId])

  // Après le rendu de la nouvelle étape (page déjà raccourcie ou allongée), on remonte au haut du formulaire
  // s'il est sorti de l'écran : calculé sur la mise en page finale, la position tombe juste.
  useLayoutEffect(() => {
    if (!scrollPending.current || !topRef.current) return
    scrollPending.current = false
    const top = topRef.current.getBoundingClientRect().top
    if (top >= NAV_HEIGHT && top < window.innerHeight * 0.4) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    window.scrollTo({ top: top + window.scrollY - NAV_HEIGHT - 24, behavior: reduce ? "auto" : "smooth" })
  }, [step, editing])

  function fill(r: RsvpResponse) {
    const [self, ...rest] = r.party ?? []
    setFirstName(self?.firstName ?? accountFirst)
    setLastName(self?.lastName ?? accountLast)
    setPresence(fromAttendance(r.attendance))
    setMine(self?.moments ?? {})
    setOthers(rest.map((p) => ({ ...p, key: newKey(), hasDiet: !!p.diet?.trim(), diet: p.diet ?? "" })))
    // Anciennes réponses : une seule restriction pour tout le monde, reprise pour la personne qui répond.
    const myDiet = self ? (self.diet ?? "") : (r.dietaryConstraints ?? "")
    setHasDiet(!!myDiet.trim())
    setDietary(myDiet)
    setMessage(r.message ?? "")
    setStep(0)
  }

  /** Réponses d'une personne pour tous les moments (un seul moment : la présence globale). */
  const answersOf = (a: Answers): Record<string, MomentAnswer> =>
    Object.fromEntries(moments.map((m) => [m.sequenceId, a[m.sequenceId] ?? (askMoments ? "unsure" : (presence ?? "unsure"))]))

  function validate(id: StepId): string | null {
    if (id === "presence") {
      if (!firstName.trim() || !lastName.trim()) return E.name
      if (!presence) return E.presence
    }
    if (id === "moments" && moments.some((m) => !mine[m.sequenceId])) return E.moments
    if (id === "party") {
      const i = others.findIndex((p) => !p.firstName.trim() || !p.lastName.trim())
      if (i >= 0) return E.personName(i + 2)
      const j = others.findIndex((p) => moments.some((m) => !p.moments[m.sequenceId]))
      if (j >= 0) return E.personMoments(others[j].firstName.trim())
      if (hasDiet && !dietary.trim()) return E.diet
      const k = others.findIndex((p) => p.hasDiet && !p.diet.trim())
      if (k >= 0) return E.personDiet(others[k].firstName.trim())
    }
    return null
  }

  function go(delta: number) {
    if (delta > 0) {
      const problem = validate(current)
      if (problem) { setError(problem); return }
    }
    setError(null)
    scrollPending.current = true
    setStep((s) => Math.max(0, Math.min(steps.length - 1, s + delta)))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!isLast) { go(1); return }
    const problem = steps.map(validate).find(Boolean)
    if (problem) { setError(problem); return }
    setLoading(true)
    setError(null)
    const coming = presence !== "no"
    const party: PartyMember[] = coming ? [
      { firstName: firstName.trim(), lastName: lastName.trim(), under10: false, moments: answersOf(mine), diet: hasDiet && dietary.trim() ? dietary.trim() : null, guestId },
      ...others.map((p) => ({
        firstName: p.firstName.trim(), lastName: p.lastName.trim(), under10: p.under10, moments: answersOf(p.moments),
        diet: p.hasDiet && p.diet.trim() ? p.diet.trim() : null,
      })),
    ] : []
    // Récapitulatif des restrictions (colonne existante, lue par l'onglet Réponses) : « Prénom Nom : … ».
    const diets = party.filter((p) => p.diet).map((p) => `${p.firstName} ${p.lastName} : ${p.diet}`).join(" · ")
    const attended = moments.filter((m) => party.some((p) => p.moments[m.sequenceId] === "yes"))
    try {
      const saved = await rsvpService.create({
        wave: "invitation",
        name: `${firstName.trim()} ${lastName.trim()}`,
        guestId,
        attendance: toAttendance[presence!],
        adults: coming ? party.filter((p) => !p.under10).length : null,
        children: coming ? party.filter((p) => p.under10).length : null,
        party: coming ? party : null,
        partySize: coming ? party.length : null,
        partyNames: coming ? party.map((p) => `${p.firstName} ${p.lastName}`).join("\n") : null,
        sequencesAttending: coming ? attended.map((m) => m.sequenceId) : null,
        daysAttending: coming ? [...new Set(attended.map((m) => m.date))] : null,
        dietaryConstraints: coming && diets ? diets : null,
        message: message.trim() || null,
      }, RSVP_TABLE)
      setPrevious(saved)
      scrollPending.current = true
      setEditing(false)
    } catch {
      setError(E.send)
    } finally {
      setLoading(false)
    }
  }

  const updateOther = (key: string, patch: Partial<Person>) => setOthers((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)))

  return (
    <Section id="reponse" eyebrow={UI.sections.reponse.eyebrow} title={UI.sections.reponse.title} narrow picto="enveloppe" decor={
      <Deco className="-right-6 -top-10 w-32 sm:-right-12 sm:-top-14 sm:w-48"><FlowerCluster flip kind="coin-hortensia" className="w-full" /></Deco>
    }>
      {/* Introduction du formulaire : masquée une fois la réponse envoyée (encadré de la réponse à la place). */}
      {(!previous || editing) && (
        <div className="-mt-4 mb-10 space-y-3 text-center text-sm leading-relaxed" style={muted}>
          <p><T>{RSVP.intro}</T></p>
          <p>{UI.rsvp.before} <strong style={{ color: "#2e2a25" }}>{RSVP.deadline}</strong>.</p>
        </div>
      )}

      <div ref={topRef} />
      {previous && !editing ? (
        <PreviousAnswer response={previous} moments={moments} onEdit={() => { fill(previous); setEditing(true) }} />
      ) : (
        <form onSubmit={submit} noValidate className="text-left">
          {/* Étapes */}
          <ol className="mb-10 flex items-center gap-2" aria-label={UI.rsvp.stepsAria}>
            {steps.map((id, i) => (
              <li key={id} className="flex flex-1 flex-col items-center gap-1.5 text-center" aria-current={i === step ? "step" : undefined}>
                <span className="h-0.5 w-full" style={{ background: i <= step ? MATTE_GOLD : "#e5dfd5" }} />
                <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: i === step ? MATTE_GOLD : "var(--p-muted)" }}>
                  {RSVP.steps[id]}
                </span>
              </li>
            ))}
          </ol>
          <p className="sr-only" aria-live="polite">{UI.rsvp.stepStatus(step + 1, steps.length, RSVP.steps[current])}</p>

          <div className="space-y-10">
            {current === "presence" && (
              <>
                <Question label={RSVP.name.label} help={RSVP.name.help} required group>
                  {/* Nom déjà connu (compte de l'invité) : en lecture seule, le cadenas permet de le modifier. */}
                  <div className="relative grid gap-4 pr-10 sm:grid-cols-2">
                    {([[UI.rsvp.firstName, firstName, setFirstName, "given-name"], [UI.rsvp.lastName, lastName, setLastName, "family-name"]] as const).map(([text, value, set, auto], i) => (
                      <input key={text} ref={i === 0 ? nameRef : undefined} value={value} onChange={(e) => set(e.target.value)} placeholder={text} aria-label={text}
                        autoComplete={auto} readOnly={nameLocked} aria-readonly={nameLocked || undefined}
                        className={`${field} ${nameLocked ? "cursor-default" : ""}`} style={{ ...fieldStyle, color: nameLocked ? "var(--p-muted)" : undefined }} />
                    ))}
                    <button type="button" onClick={() => { setNameLocked((v) => !v); if (nameLocked) requestAnimationFrame(() => nameRef.current?.focus()) }}
                      aria-label={nameLocked ? UI.rsvp.unlockName : UI.rsvp.lockName} title={nameLocked ? UI.rsvp.unlockName : UI.rsvp.lockName}
                      className="absolute right-0 top-1 flex size-8 items-center justify-center transition-colors hover:text-[#a8844f]"
                      style={{ color: nameLocked ? "var(--p-muted)" : MATTE_GOLD }}>
                      {nameLocked ? <Lock className="size-4" aria-hidden /> : <LockOpen className="size-4" aria-hidden />}
                    </button>
                  </div>
                </Question>
                <Question label={RSVP.attendance.label} help={RSVP.attendance.help} required group>
                  <div className="flex flex-wrap gap-3">
                    {(["yes", "no", "unsure"] as const).map((v) => (
                      <Choice key={v} selected={presence === v} onClick={() => setPresence(v)}>{RSVP.attendance[v]}</Choice>
                    ))}
                  </div>
                </Question>
              </>
            )}

            {current === "moments" && (
              <Question label={RSVP.moments.label} help={RSVP.moments.help} required group>
                <MomentAnswers moments={moments} value={mine} onChange={(id, a) => setMine((p) => ({ ...p, [id]: a }))}
                  onChangeAll={(a) => setMine(Object.fromEntries(moments.map((m) => [m.sequenceId, a])))} />
              </Question>
            )}

            {current === "party" && (
              <Question label={RSVP.party.label} help={RSVP.party.help} group>
                <p className="mb-5 text-center text-sm" role="status" style={{ color: MATTE_GOLD }}>
                  <strong className="text-2xl font-normal" style={heading}>{count}</strong> {UI.rsvp.total(count)}
                  {others.some((p) => p.under10) && UI.rsvp.under10Count(others.filter((p) => p.under10).length)}
                </p>
                <div className="space-y-5">
                  {/* La personne qui répond : ses restrictions alimentaires. */}
                  <div className="border p-4 sm:p-5" style={{ borderColor: "#e5dfd5", borderRadius: "var(--p-radius)" }}>
                    <div className="mb-3 flex items-baseline justify-between gap-3">
                      <span className="text-[10.5px] uppercase tracking-[0.16em]" style={muted}>{UI.rsvp.you}</span>
                      <span className="text-lg" style={heading}>{firstName} {lastName}</span>
                    </div>
                    <DietField id="rsvp-diet-0" label={RSVP.dietary.checkSelf} checked={hasDiet} value={dietary}
                      onCheck={setHasDiet} onChange={setDietary} />
                  </div>
                  {others.length === 0 && <p className="text-center text-sm italic" style={muted}>{RSVP.party.alone}</p>}
                  {others.map((p, i) => (
                    <div key={p.key} className="border p-4 sm:p-5" style={{ borderColor: "#e5dfd5", borderRadius: "var(--p-radius)" }}>
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-[10.5px] uppercase tracking-[0.16em]" style={muted}>{UI.rsvp.person(i + 2)}</span>
                        <button type="button" className="text-xs underline" style={muted}
                          onClick={() => setOthers((list) => list.filter((x) => x.key !== p.key))}>{UI.rsvp.remove}</button>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <input value={p.firstName} onChange={(e) => updateOther(p.key, { firstName: e.target.value })} placeholder={UI.rsvp.firstName}
                          aria-label={UI.rsvp.firstNameOf(i + 2)} className={field} style={fieldStyle} />
                        <input value={p.lastName} onChange={(e) => updateOther(p.key, { lastName: e.target.value })} placeholder={UI.rsvp.lastName}
                          aria-label={UI.rsvp.lastNameOf(i + 2)} className={field} style={fieldStyle} />
                      </div>
                      <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-sm">
                        <input type="checkbox" checked={p.under10} onChange={(e) => updateOther(p.key, { under10: e.target.checked })}
                          className="size-4" style={{ accentColor: MATTE_GOLD }} />
                        {RSVP.party.under10}
                      </label>
                      <div className="mt-3">
                        <DietField id={`rsvp-diet-${p.key}`} label={`${p.firstName.trim() || UI.rsvp.thisPerson} ${RSVP.dietary.checkOther.toLowerCase()}`}
                          checked={p.hasDiet} value={p.diet}
                          onCheck={(v) => updateOther(p.key, { hasDiet: v })} onChange={(v) => updateOther(p.key, { diet: v })} />
                      </div>
                      <div className="mt-5">
                        <MomentAnswers moments={moments} value={p.moments} compact
                          onChange={(id, a) => updateOther(p.key, { moments: { ...p.moments, [id]: a } })}
                          onChangeAll={(a) => updateOther(p.key, { moments: Object.fromEntries(moments.map((m) => [m.sequenceId, a])) })} />
                      </div>
                    </div>
                  ))}
                  <div className="text-center">
                    <button type="button" className={button} style={buttonStyle}
                      onClick={() => setOthers((list) => [...list, { key: newKey(), firstName: "", lastName: lastName.trim(), under10: false, moments: {}, hasDiet: false, diet: "" }])}>
                      + {RSVP.party.add}
                    </button>
                  </div>
                </div>
              </Question>
            )}

            {current === "word" && (
              <>
                <Question id="rsvp-msg" label={RSVP.message.label} help={RSVP.message.help}>
                  <textarea id="rsvp-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={UI.rsvp.messagePlaceholder}
                    className={`${field} resize-y`} style={fieldStyle} />
                </Question>
              </>
            )}
          </div>

          {error && <p className="mt-8 text-sm" style={{ color: "#9b2c2c" }} role="alert">{error}</p>}

          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            {step > 0 && (
              <button type="button" className="px-4 py-3 text-xs uppercase tracking-[0.24em] underline-offset-4 hover:underline" style={muted} onClick={() => go(-1)}>
                {UI.rsvp.previous}
              </button>
            )}
            <button type="submit" disabled={loading} className={button} style={buttonStyle}>
              {isLast ? (loading ? UI.rsvp.sending : UI.rsvp.send) : UI.rsvp.next}
            </button>
            {previous && (
              <button type="button" className="text-xs underline" style={muted} onClick={() => { fill(previous); scrollPending.current = true; setEditing(false) }}>
                {UI.rsvp.cancel}
              </button>
            )}
          </div>
        </form>
      )}
    </Section>
  )
}

/** Allergies ou restrictions alimentaires d'une personne : case à cocher, zone de texte si cochée. */
function DietField({ id, label: text, checked, value, onCheck, onChange }: {
  id: string; label: string; checked: boolean; value: string; onCheck: (v: boolean) => void; onChange: (v: string) => void
}) {
  const { RSVP, UI } = useContent()
  return (
    <div>
      <label className="flex cursor-pointer items-center gap-2.5 text-sm">
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)}
          className="size-4" style={{ accentColor: MATTE_GOLD }} aria-controls={id} aria-expanded={checked} />
        {text}
      </label>
      {checked && (
        <textarea id={id} rows={2} value={value} onChange={(e) => onChange(e.target.value)} autoFocus aria-label={`${text} : ${UI.rsvp.dietDetails}`}
          placeholder={`${RSVP.dietary.help} ${UI.rsvp.dietExample}`} className={`${field} mt-2 resize-y`} style={fieldStyle} />
      )}
    </div>
  )
}

/** Oui / Non / Je ne sais pas encore pour chaque moment ; rien de sélectionné par défaut. Sélection rapide en tête. */
function MomentAnswers({ moments, value, onChange, onChangeAll, compact = false }: {
  moments: (Moment & { day: string })[]
  value: Answers
  onChange: (sequenceId: string, answer: MomentAnswer) => void
  onChangeAll: (answer: MomentAnswer) => void
  compact?: boolean
}) {
  const { RSVP } = useContent()
  return (
    <div className={compact ? "space-y-3" : "space-y-5"}>
      {moments.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b pb-3" style={{ borderColor: "#e5dfd5" }}>
          <span className="mr-1 text-xs" style={muted}>{RSVP.answersAll.label}</span>
          {ANSWER_ORDER.map((a) => {
            const all = moments.every((m) => value[m.sequenceId] === a)
            return (
              <button key={a} type="button" aria-pressed={all} onClick={() => onChangeAll(a)}
                className="whitespace-nowrap border border-dashed px-2.5 py-1 text-xs transition-colors"
                style={{ borderColor: MATTE_GOLD, color: all ? "#fff" : MATTE_GOLD, background: all ? MATTE_GOLD : "transparent", borderRadius: "var(--p-radius)" }}>
                {RSVP.answersAll[a]}
              </button>
            )
          })}
        </div>
      )}
      {moments.map((m) => (
        <div key={m.sequenceId} role="radiogroup" aria-label={m.title}
          className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
          <span className={compact ? "text-sm" : "text-base"}>
            {m.title}
            <span className="block text-xs" style={muted}>{m.day}{isTodo(m.time) ? "" : ` · ${m.time}`}</span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            {ANSWER_ORDER.map((a) => {
              const on = value[m.sequenceId] === a
              return (
                <button key={a} type="button" role="radio" aria-checked={on} onClick={() => onChange(m.sequenceId, a)}
                  className="whitespace-nowrap border px-2.5 py-1.5 text-xs leading-tight transition-colors"
                  style={{ borderColor: on ? MATTE_GOLD : "#d8d2c8", background: on ? MATTE_GOLD : "transparent", color: on ? "#fff" : "#2e2a25", borderRadius: "var(--p-radius)" }}>
                  {RSVP.answers[a]}
                </button>
              )
            })}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Réponse déjà envoyée : résumé par personne et par moment. */
function PreviousAnswer({ response: r, moments, onEdit }: { response: RsvpResponse; moments: (Moment & { day: string })[]; onEdit: () => void }) {
  const { RSVP, UI } = useContent()
  const presence = fromAttendance(r.attendance)
  const party = r.party ?? []
  const title = UI.rsvp.done[presence]
  const showMoments = presence !== "no" && party.length > 0 && moments.length > 0
  const hasUnsure = showMoments && party.some((p) => moments.some((m) => (p.moments[m.sequenceId] ?? "unsure") === "unsure"))
  return (
    <div className="border p-6 text-center sm:p-8" style={{ borderColor: MATTE_GOLD }} role="status">
      <p className="text-3xl" style={heading}>{title}</p>
      <p className="mt-4 text-sm leading-relaxed" style={muted}>
        {UI.rsvp.savedOn(new Date(r.createdAt).toLocaleDateString(UI.locale, { day: "numeric", month: "long", year: "numeric" }))}{" "}
        {RSVP.attendance[presence].toLowerCase()}
        {presence !== "no" && party.length > 0 && ` · ${UI.rsvp.people(party.length)}`}.
      </p>
      {showMoments && (
        // Une carte par personne : chaque moment sur sa ligne, la réponse à droite (icône + texte).
        <ul className="mx-auto mt-6 max-w-md space-y-4 text-left">
          {party.map((p, i) => (
            <li key={i} className="border bg-white/60 px-4 py-3 sm:px-5" style={{ borderColor: "rgba(0,0,0,.1)", borderRadius: "var(--p-radius)" }}>
              <p className="text-xl" style={heading}>
                {p.firstName} {p.lastName}
                {p.under10 && <span className="ml-2 align-middle text-xs" style={muted}>{UI.rsvp.under10}</span>}
              </p>
              {p.diet && <p className="text-xs italic" style={muted}>{UI.rsvp.restrictions} {p.diet}</p>}
              <ul className="mt-2 divide-y text-sm" style={{ borderColor: "rgba(0,0,0,.06)" }}>
                {moments.map((m) => {
                  const a = p.moments[m.sequenceId] ?? "unsure"
                  const Icon = a === "yes" ? Check : a === "no" ? X : CircleHelp
                  return (
                    <li key={m.sequenceId} className="flex items-center justify-between gap-3 py-2" style={{ borderColor: "rgba(0,0,0,.06)" }}>
                      <span>{m.title}</span>
                      <span className="flex shrink-0 items-center gap-1.5 text-xs"
                        style={a === "yes" ? { color: MATTE_GOLD, fontWeight: 600 } : a === "no" ? muted : { color: "#9a6b2f", fontStyle: "italic" }}>
                        <Icon className="size-4" aria-hidden />{RSVP.answers[a]}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {hasUnsure && (
        <p className="mx-auto mt-5 max-w-md text-sm leading-relaxed" style={muted}>
          {UI.rsvp.unsureLater} <strong style={{ color: "#2e2a25" }}>{RSVP.deadline}</strong>.
        </p>
      )}
      {/* Bouton bien visible (même style que les boutons du formulaire, fond or) : on peut modifier jusqu'à la date limite. */}
      <button type="button" className={`${button} mt-8 inline-flex items-center gap-2`}
        style={{ ...buttonStyle, background: MATTE_GOLD, color: "#fff" }} onClick={onEdit}>
        <Pencil className="size-4" aria-hidden />{UI.rsvp.edit}
      </button>
    </div>
  )
}

/** Réponse impossible tant que le programme de l'invité n'est pas préparé. */
function RsvpPending({ unknown = false }: { unknown?: boolean }) {
  const { PROGRAMME, UI } = useContent()
  return (
    <Section id="reponse" eyebrow={UI.sections.reponse.eyebrow} title={UI.sections.reponse.title} narrow picto="enveloppe">
      <p className="-mt-4 text-center text-sm leading-relaxed" style={muted}><T>{unknown ? PROGRAMME.unknownReply : PROGRAMME.pendingReply}</T></p>
    </Section>
  )
}

/** Une question du formulaire : intitulé, aide, astérisque si obligatoire. group = plusieurs champs (fieldset). */
function Question({ id, label: text, help, required = false, group = false, children }: {
  id?: string; label: string; help?: string; required?: boolean; group?: boolean; children: React.ReactNode
}) {
  const title = (
    <>
      <span className="text-xl" style={{ ...heading, color: "#2e2a25" }}>
        {text}{required && <span style={{ color: MATTE_GOLD }} aria-hidden> *</span>}
      </span>
      {help && <span className="mt-1 block text-sm leading-relaxed" style={muted}>{help}</span>}
    </>
  )
  return group ? (
    <fieldset aria-required={required || undefined}>
      <legend className="mb-4 block">{title}</legend>
      {children}
    </fieldset>
  ) : (
    <div>
      <label htmlFor={id} className="mb-2 block">{title}</label>
      {children}
    </div>
  )
}

function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} className="whitespace-nowrap border px-4 py-3.5 text-lg transition-colors"
      style={{ ...heading, borderColor: selected ? MATTE_GOLD : "#d8d2c8", background: selected ? MATTE_GOLD : "transparent", color: selected ? "#fff" : "#2e2a25", borderRadius: "var(--p-radius)" }}>
      {children}
    </button>
  )
}

// ── 10. Merci (polaroïd et petit mot, comme sur le mood board) ─────────────────

const script = { fontFamily: "'Nickainley', var(--p-heading)", color: MATTE_GOLD }

function ThanksSection({ declined }: { declined: boolean }) {
  const { THANKS, UI } = useContent()
  return (
    <section aria-label={UI.thanks.aria} className="px-4 pb-6 pt-14 sm:pt-20">
      <div className="relative mx-auto max-w-sm sm:max-w-md">
        {/* Ruban derrière le polaroïd et le mot (pas de z-index), comme posé dessous. */}
        <Reveal from="up" delay={200} className="pointer-events-none absolute -right-8 -top-6 h-[96%] sm:-right-24"><Ribbon className="h-full w-auto" /></Reveal>
        <Reveal from="zoom" className="relative">
          <Polaroid src="/sj-invitation/polaroid-merci.webp" rotate={3} square className="mx-auto w-[80%]" />
        </Reveal>
        <Reveal delay={350} className="relative z-20 -mt-14 ml-auto w-[78%] sm:-mr-8">
          <div className="px-6 py-6 text-center sm:px-8" style={{ ...PAPER_STYLE, transform: "rotate(-1.5deg)" }}>
            <p className="text-4xl sm:text-5xl" style={script}>{declined ? THANKS.titleDeclined : THANKS.title}</p>
            <p className="mt-3 text-base leading-relaxed sm:text-lg" style={heading}>{declined ? THANKS.textDeclined : THANKS.text}</p>
            <p className="mt-3 text-sm italic" style={{ ...heading, ...muted }}>{THANKS.closing}</p>
            <p className="mt-1 text-3xl sm:text-4xl" style={script}>{THANKS.signature}</p>
          </div>
        </Reveal>
        <Deco className="-bottom-12 -left-12 w-40 sm:-left-28 sm:w-52" delay={500}><FlowerCluster flip kind="bouquet-roses" className="w-full" /></Deco>
      </div>
    </section>
  )
}

// ── Pied de page ──────────────────────────────────────────────────────────────

function Footer() {
  const { UI } = useContent()
  const { member, signOut } = useGalleryAuth()
  return (
    <footer className="px-6 pb-12 pt-6 text-center">
      <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs" style={muted}>
        <Link to={INVITATION_ROUTES.opened} className="underline">{UI.footer.letter}</Link>
        {member?.role === "admin" && <Link to={INVITATION_ROUTES.admin} className="underline">{UI.common.admin}</Link>}
        <button type="button" className="underline" onClick={() => void signOut()}>{UI.common.signOut}</button>
      </div>
      <LangSwitch className="mt-4 justify-center" />
      <p className="mt-6 text-[10px]" style={muted}>
        {UI.footer.rings} : <a href="https://pngimg.com" target="_blank" rel="noreferrer" className="underline">pngimg.com</a>,{" "}
        <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noreferrer" className="underline">CC BY-NC 4.0</a>
      </p>
    </footer>
  )
}
