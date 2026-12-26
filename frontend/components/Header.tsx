"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { leagues, LeagueListItem } from "@/lib/api";
import { homePath } from "@/lib/home";
import Logo from "@/components/Logo";

interface NavEntry { href: string; icon: string; label: string; description: string; }

const NAV_PERSONAL: NavEntry[] = [
  { href: "/ligues",        icon: "🏔️", label: "Mes Ski Clubs", description: "Créer, rejoindre ou changer de club" },
  { href: "/pronostics",    icon: "📝", label: "Mes Pronos",    description: "Pronos saison et pronos course" },
  { href: "/mes-resultats", icon: "📊", label: "Mes Résultats", description: "Ton score et tes classements" },
  { href: "/compte",        icon: "👤", label: "Mon Compte",    description: "Profil, mot de passe et suggestions" },
];

const NAV_LEAGUE: NavEntry[] = [
  { href: "/ligue/pronostics",        icon: "📝", label: "Pronos du Ski Club",     description: "Les choix de chaque membre" },
  { href: "/ligue/biathlete",         icon: "🔎", label: "Focus Biathlète",        description: "Qui a misé sur qui ?" },
  { href: "/ligue/classement",        icon: "🏆", label: "Classement du Ski Club", description: "Résultats et évolution du club" },
  { href: "/ligue/classement/detail", icon: "🔍", label: "Détail des scores",      description: "Les points de chacun, prono par prono" },
];

const NAV_IBU: NavEntry[] = [
  { href: "/calendrier", icon: "📅", label: "Calendrier & Résultats", description: "Toutes les courses de la saison" },
  { href: "/classement", icon: "🏅", label: "Classements généraux",   description: "Général et petits globes" },
];

/** Entrée du menu correspondant à la page affichée, sous-pages comprises : la
 * plus précise l'emporte (/ligue/classement/detail avant /ligue/classement). */
function activeHref(items: NavEntry[], pathname: string): string | undefined {
  return items
    .map(({ href }) => href)
    .filter((href) => pathname === href || pathname.startsWith(href + "/"))
    .sort((a, b) => b.length - a.length)[0];
}

// Pages accessibles en hors-saison (doit correspondre à BYPASS_PATHS dans AppGuard)
const OFFSEASON_ACCESSIBLE = new Set(["/ligues", "/compte", "/calendrier"]);

/** Une couleur par « coin » : sobre au repos, pastille colorée au survol
 * et quand la page affichée appartient à ce coin. Classes écrites en entier
 * pour que Tailwind les détecte. */
const THEMES = {
  personal: {
    icon: "👤",
    hover: "hover:bg-blue-50 hover:text-blue-800",
    on: "bg-blue-100 text-blue-800",
    bar: "bg-blue-500",
    item: "bg-blue-50 text-blue-800",
    tile: "bg-blue-100",
  },
  ibu: {
    icon: "🌍",
    hover: "hover:bg-teal-50 hover:text-teal-800",
    on: "bg-teal-100 text-teal-800",
    bar: "bg-teal-500",
    item: "bg-teal-50 text-teal-800",
    tile: "bg-teal-100",
  },
  club: {
    icon: "🏔️",
    hover: "hover:bg-violet-50 hover:text-violet-800",
    on: "bg-violet-100 text-violet-800",
    bar: "bg-violet-500",
    item: "bg-violet-50 text-violet-800",
    tile: "bg-violet-100",
  },
} as const;
type ThemeKey = keyof typeof THEMES;
type MenuKey = "personal" | "league" | "clubs" | "ibu";

function Chevron({ open = false, className = "w-3.5 h-3.5" }: { open?: boolean; className?: string }) {
  return (
    <svg className={`${className} transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.36 6.64a9 9 0 1 1-12.73 0" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 2v10" />
    </svg>
  );
}

/** Petit point rouge « il te reste des pronos à remplir ». */
function TodoDot() {
  return (
    <span className="relative flex w-2 h-2" title="Il te reste des pronos à remplir">
      <span className="absolute inline-flex w-full h-full rounded-full bg-red-400 opacity-75 animate-ping" />
      <span className="relative inline-flex w-2 h-2 rounded-full bg-red-500" />
    </span>
  );
}

/** Pastille ronde avec l'initiale du pseudo (même style que Mon Compte). */
function Avatar({ name, size = "w-7 h-7 text-xs" }: { name: string; size?: string }) {
  return (
    <span className={`${size} shrink-0 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center ring-2 ring-white`}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/** Bouton d'un coin dans la barre (ordinateur). */
function NavTrigger({
  theme, label, open, active, disabled = false, dot = false,
}: {
  theme: ThemeKey;
  label: string;
  open: boolean;
  active: boolean;
  disabled?: boolean;
  dot?: boolean;
}) {
  const t = THEMES[theme];
  const state = disabled
    ? "text-gray-300 cursor-not-allowed"
    : open || active ? t.on : `text-gray-600 ${t.hover}`;
  return (
    <button className={`relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors ${state}`}>
      <span aria-hidden className={disabled ? "opacity-40" : ""}>{t.icon}</span>
      {label}
      {dot && <TodoDot />}
      <Chevron className="w-3.5 h-3.5 mt-0.5 opacity-70" />
      {/* Trait de couleur posé sur le bord bas du bandeau : la section en cours */}
      {active && !disabled && (
        <span className={`absolute -bottom-3 left-3 right-3 h-0.75 rounded-full ${t.bar}`} />
      )}
    </button>
  );
}

/** Contenu d'une ligne de menu : tuile icône, titre et description. */
function MenuRow({ theme, icon, label, description, muted = false }: {
  theme: ThemeKey; icon: string; label: string; description?: string; muted?: boolean;
}) {
  return (
    <>
      <span
        aria-hidden
        className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-base ${
          muted ? "bg-gray-100 opacity-40" : THEMES[theme].tile
        }`}
      >
        {icon}
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block text-sm font-medium truncate">{label}</span>
        {description && <span className={`block mt-0.5 text-xs ${muted ? "text-gray-300" : "text-gray-500"}`}>{description}</span>}
      </span>
    </>
  );
}

const MENU_ROW = "w-full flex items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors";
const MENU_PANEL = "absolute top-full left-0 mt-1 w-76 bg-white border border-gray-200 rounded-xl shadow-lg p-1.5 z-50";

/** Pages d'un coin : menu déroulant (ordinateur) et tiroir (mobile). */
function NavList({ items, theme, onNavigate, isFutureSeason }: {
  items: NavEntry[]; theme: ThemeKey; onNavigate: () => void; isFutureSeason: boolean;
}) {
  const current = activeHref(items, usePathname());
  return (
    <div className="flex flex-col gap-0.5">
      {items.map(({ href, ...row }) =>
        isFutureSeason && !OFFSEASON_ACCESSIBLE.has(href) ? (
          <span key={href} title="Disponible à partir du 1er octobre" className={`${MENU_ROW} text-gray-400 cursor-not-allowed select-none`}>
            <MenuRow theme={theme} {...row} muted />
          </span>
        ) : (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={current === href ? "page" : undefined}
            className={`${MENU_ROW} ${current === href ? THEMES[theme].item : "text-gray-800 hover:bg-gray-50"}`}
          >
            <MenuRow theme={theme} {...row} />
          </Link>
        )
      )}
    </div>
  );
}

/** Ski clubs à sélectionner. */
function ClubList({ clubs, onSelect }: { clubs: LeagueListItem[]; onSelect: (lg: LeagueListItem) => void }) {
  return (
    <div className="flex flex-col gap-0.5 max-h-64 overflow-y-auto">
      {clubs.map((lg) => (
        <button key={lg.league_id} onClick={() => onSelect(lg)} className={`${MENU_ROW} text-gray-800 hover:bg-gray-50`}>
          <MenuRow theme="club" icon="🏔️" label={lg.name} />
        </button>
      ))}
    </div>
  );
}

/** "Changer de ski club" du menu du club sélectionné : les AUTRES clubs du
 * joueur se déplient juste en dessous, au survol (ordinateur) ou à l'appui.
 * On reste sur la page courante, qui se recharge avec le nouveau club.
 * Rien si le joueur n'a qu'un club. */
function SwitchClubs({
  leagues: all, currentId, onSelect, onClose, openOnHover = false,
}: {
  leagues: LeagueListItem[];
  currentId: string;
  onSelect: (lg: LeagueListItem) => void;
  onClose: () => void;
  openOnHover?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const others = all.filter((lg) => lg.league_id !== currentId);
  if (others.length === 0) return null;

  return (
    <div className="mt-1.5 pt-1.5 border-t border-gray-100">
      <button
        onMouseEnter={openOnHover ? () => setOpen(true) : undefined}
        onClick={() => setOpen((v) => openOnHover || !v)}
        aria-expanded={open}
        className={`${MENU_ROW} justify-between text-sm text-gray-600 hover:bg-gray-50 hover:text-gray-900`}
      >
        🔁 Changer de ski club
        <Chevron open={open} className="w-4 h-4 shrink-0" />
      </button>
      {open && <ClubList clubs={others} onSelect={(lg) => { onSelect(lg); onClose(); }} />}
    </div>
  );
}

function DropdownMenu({
  items, theme, onClose, isFutureSeason = false, children,
}: {
  items: NavEntry[];
  theme: ThemeKey;
  onClose: () => void;
  isFutureSeason?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={MENU_PANEL}>
      <NavList items={items} theme={theme} onNavigate={onClose} isFutureSeason={isFutureSeason} />
      {children}
    </div>
  );
}

/** En-tête d'une section du menu tiroir (mobile). */
function MobileSectionButton({
  theme, label, open, active, dot = false, onClick,
}: {
  theme: ThemeKey;
  label: string;
  open: boolean;
  active: boolean;
  dot?: boolean;
  onClick: () => void;
}) {
  const t = THEMES[theme];
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
        open || active ? t.on : `text-gray-700 ${t.hover}`
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span aria-hidden>{t.icon}</span>
        <span className="truncate">{label}</span>
        {dot && <TodoDot />}
      </span>
      <Chevron open={open} className="w-4 h-4 shrink-0" />
    </button>
  );
}

export default function Header() {
  const { user, currentLeague, selectLeague, hasPronos, signOut } = useAuth();
  const { selected, setSelected, defaultSeason, availableSeasons, isReadOnly, isFutureSeason, isOffSeason } = useSeason();
  const router = useRouter();
  const pathname = usePathname();

  // La vue "Mon Ski Club" n'est gatée par hasPronos que pour la saison en cours
  // (on force à remplir ses pronos avant de voir les autres) — une saison
  // archivée reste consultable même sans pronos remplis pour la saison en cours.
  const leagueAccessible = hasPronos || selected.code !== defaultSeason.code;

  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobileSection, setMobileSection] = useState<MenuKey | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Liste des ski clubs pour le sélecteur rapide "Le Coin Ski Club" (aucun
  // club sélectionné) et "Changer de ski club" (dans le menu du club
  // sélectionné) — DB pure, pas besoin de cache ;
  // refetch à chaque changement de page pour rester à jour après une
  // création/adhésion faite depuis /ligues.
  const [myLeagues, setMyLeagues] = useState<LeagueListItem[]>([]);
  useEffect(() => {
    if (!user) { setMyLeagues([]); return; }
    leagues.mine(user.token).then(setMyLeagues).catch(() => setMyLeagues([]));
  }, [user, pathname]);

  function enterMenu(menu: MenuKey) {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpenMenu(menu);
  }

  function leaveMenu() {
    closeTimer.current = setTimeout(() => setOpenMenu(null), 150);
  }

  function handleLogout() {
    signOut();
    setDrawerOpen(false);
    router.push("/login");
  }

  if (!user) return null;

  // Bandeau visible quand on consulte une saison archivée (≠ saison par défaut)
  const isViewingPastSeason = selected.code !== availableSeasons[0]?.code;

  // Coin auquel appartient la page affichée (pour le surligner)
  const activeSection: ThemeKey | null =
    activeHref(NAV_PERSONAL, pathname) ? "personal"
    : activeHref(NAV_IBU, pathname) ? "ibu"
    : pathname.startsWith("/ligue/") ? "club"
    : null;

  // Pronos saison incomplets alors qu'on peut encore les remplir
  const pronosTodo = !hasPronos && !isReadOnly && !isFutureSeason;

  return (
    <>
      {isFutureSeason && (
        <div className="bg-blue-50 border-b border-blue-200 px-4 py-1.5 text-center text-xs text-blue-700 sticky top-0 z-40">
          ⏳ La saison {selected.label} n&apos;a pas encore commencé — l&apos;espace pronos ouvrira le 1er octobre
        </div>
      )}
      {!isFutureSeason && isViewingPastSeason && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-center text-xs text-amber-700 sticky top-0 z-40">
          📖 Consultation de la saison {selected.label} — lecture seule
        </div>
      )}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-4">

          {/* Logo + sélecteur de saison */}
          <div className="flex items-center gap-3 shrink-0">
            <Link href={homePath(isOffSeason)} aria-label="Clean Shot — accueil">
              <Logo height={36} />
            </Link>
            {availableSeasons.length > 1 && (
              <label
                className={`relative flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                  isReadOnly
                    ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                    : "border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100"
                }`}
              >
                <span aria-hidden>{isReadOnly ? "📖" : "❄️"}</span>
                <select
                  aria-label="Saison"
                  value={selected.code}
                  onChange={(e) => {
                    const s = availableSeasons.find((x) => x.code === e.target.value);
                    if (s) setSelected(s);
                  }}
                  className="appearance-none bg-transparent pr-4 cursor-pointer focus:outline-none"
                >
                  {availableSeasons.map((s) => (
                    <option key={s.code} value={s.code}>{s.label}</option>
                  ))}
                </select>
                <Chevron className="w-3 h-3 absolute right-2 pointer-events-none opacity-70" />
              </label>
            )}
          </div>

          {/* Desktop nav */}
          <nav className="hidden md:flex items-center gap-1.5">

            {/* Dropdown "Mon Coin Perso" */}
            <div
              className="relative"
              onMouseEnter={() => enterMenu("personal")}
              onMouseLeave={leaveMenu}
            >
              <NavTrigger
                theme="personal"
                label="Mon Coin Perso"
                open={openMenu === "personal"}
                active={activeSection === "personal"}
                dot={pronosTodo}
              />
              {openMenu === "personal" && (
                <DropdownMenu items={NAV_PERSONAL} theme="personal" onClose={() => setOpenMenu(null)} isFutureSeason={isFutureSeason} />
              )}
            </div>

            {/* Dropdown "Le Coin IBU" */}
            <div
              className="relative"
              onMouseEnter={() => enterMenu("ibu")}
              onMouseLeave={leaveMenu}
            >
              <NavTrigger
                theme="ibu"
                label="Le Coin IBU"
                open={openMenu === "ibu"}
                active={activeSection === "ibu"}
              />
              {openMenu === "ibu" && (
                <DropdownMenu items={NAV_IBU} theme="ibu" onClose={() => setOpenMenu(null)} isFutureSeason={isFutureSeason} />
              )}
            </div>

            {/* Dropdown "Le Coin Ski Club" — sélecteur rapide, visible seulement si AUCUNE ligue sélectionnée */}
            {!currentLeague && (
              <div
                className="relative"
                onMouseEnter={() => enterMenu("clubs")}
                onMouseLeave={leaveMenu}
              >
                <NavTrigger
                  theme="club"
                  label="Le Coin Ski Club"
                  open={openMenu === "clubs"}
                  active={activeSection === "club"}
                  disabled={myLeagues.length === 0}
                />
                {openMenu === "clubs" && (
                  myLeagues.length === 0 ? (
                    <div className="absolute top-full left-0 mt-1 w-64 bg-white border border-gray-200 rounded-xl shadow-lg p-4 z-50">
                      <p className="text-sm text-gray-500 text-center">
                        🏔️ Crée ou rejoins un ski club pour commencer
                      </p>
                    </div>
                  ) : (
                    <div className={MENU_PANEL}>
                      <ClubList
                        clubs={myLeagues}
                        onSelect={(lg) => { selectLeague({ league_id: lg.league_id, name: lg.name }); setOpenMenu(null); }}
                      />
                      <div className="mt-1.5 pt-1.5 border-t border-gray-100">
                        <Link href="/ligues" onClick={() => setOpenMenu(null)} className={`${MENU_ROW} text-sm text-violet-700 hover:bg-gray-50`}>
                          ⚙️ Gérer mes ski clubs
                        </Link>
                      </div>
                    </div>
                  )
                )}
              </div>
            )}

            {/* Dropdown du club sélectionné */}
            {currentLeague && (
              <div
                className="relative"
                onMouseEnter={() => enterMenu("league")}
                onMouseLeave={leaveMenu}
              >
                <NavTrigger
                  theme="club"
                  label={currentLeague.name}
                  open={openMenu === "league"}
                  active={activeSection === "club"}
                  disabled={!leagueAccessible}
                />
                {openMenu === "league" && (
                  leagueAccessible
                    ? (
                      <DropdownMenu items={NAV_LEAGUE} theme="club" onClose={() => setOpenMenu(null)} isFutureSeason={isFutureSeason}>
                        <SwitchClubs
                          openOnHover
                          leagues={myLeagues}
                          currentId={currentLeague.league_id}
                          onSelect={(lg) => selectLeague({ league_id: lg.league_id, name: lg.name })}
                          onClose={() => setOpenMenu(null)}
                        />
                      </DropdownMenu>
                    )
                    : (
                      <div className={MENU_PANEL}>
                        <p className="text-sm text-gray-500 text-center p-3">
                          📝 Remplis tes pronos pour accéder à cette vue
                        </p>
                        <SwitchClubs
                          openOnHover
                          leagues={myLeagues}
                          currentId={currentLeague.league_id}
                          onSelect={(lg) => selectLeague({ league_id: lg.league_id, name: lg.name })}
                          onClose={() => setOpenMenu(null)}
                        />
                      </div>
                    )
                )}
              </div>
            )}
          </nav>

          {/* Desktop : règles + compte + déconnexion */}
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <Link
              href="/reglement"
              className={`px-3 py-1 rounded-full border text-sm transition-colors ${
                pathname === "/reglement"
                  ? "border-gray-300 bg-gray-100 text-gray-900"
                  : "border-gray-200 text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              📘 Comment jouer
            </Link>
            <Link
              href="/compte"
              title="Mon compte"
              className={`flex items-center gap-2 pl-1 pr-3 py-1 rounded-full transition-colors ${
                pathname === "/compte" ? "bg-blue-100" : "hover:bg-gray-100"
              }`}
            >
              <Avatar name={user.username} />
              <span className="text-sm font-medium text-gray-800 max-w-32 truncate">{user.username}</span>
            </Link>
            <button
              onClick={handleLogout}
              title="Me déconnecter"
              aria-label="Me déconnecter"
              className="p-2 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
            >
              <LogoutIcon />
            </button>
          </div>

          {/* Mobile : hamburger (point rouge si pronos à remplir) */}
          <button
            className="md:hidden relative p-2 rounded-md text-gray-500 hover:bg-gray-100"
            onClick={() => setDrawerOpen(true)}
            aria-label="Menu"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            {pronosTodo && (
              <span className="absolute top-1 right-1"><TodoDot /></span>
            )}
          </button>
        </div>
      </header>

      {/* Mobile drawer */}
      {drawerOpen && (
        <>
          <div className="fixed inset-0 bg-black/30 z-40 md:hidden" onClick={() => setDrawerOpen(false)} />
          <div className="fixed top-0 right-0 h-full w-72 bg-white shadow-xl z-50 flex flex-col md:hidden">

            {/* Header */}
            <div className="flex items-center justify-between px-4 h-14 border-b border-gray-100">
              <Logo height={32} />
              <button onClick={() => setDrawerOpen(false)} className="p-2 text-gray-400 hover:text-gray-600">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-2">

              {/* Section Mon Coin Perso */}
              <div className="px-3">
                <MobileSectionButton
                  theme="personal"
                  label="Mon Coin Perso"
                  open={mobileSection === "personal"}
                  active={activeSection === "personal"}
                  dot={pronosTodo}
                  onClick={() => setMobileSection(mobileSection === "personal" ? null : "personal")}
                />
                {mobileSection === "personal" && (
                  <div className="mt-1">
                    <NavList items={NAV_PERSONAL} theme="personal" onNavigate={() => setDrawerOpen(false)} isFutureSeason={isFutureSeason} />
                  </div>
                )}
              </div>

              {/* Section Le Coin IBU */}
              <div className="px-3 mt-1">
                <MobileSectionButton
                  theme="ibu"
                  label="Le Coin IBU"
                  open={mobileSection === "ibu"}
                  active={activeSection === "ibu"}
                  onClick={() => setMobileSection(mobileSection === "ibu" ? null : "ibu")}
                />
                {mobileSection === "ibu" && (
                  <div className="mt-1">
                    <NavList items={NAV_IBU} theme="ibu" onNavigate={() => setDrawerOpen(false)} isFutureSeason={isFutureSeason} />
                  </div>
                )}
              </div>

              {/* Section Ski Club */}
              <div className="px-3 mt-1">
                {currentLeague ? (
                  <>
                    <MobileSectionButton
                      theme="club"
                      label={currentLeague.name}
                      open={mobileSection === "league"}
                      active={activeSection === "club"}
                      onClick={() => setMobileSection(mobileSection === "league" ? null : "league")}
                    />
                    {mobileSection === "league" && (
                      <div className="mt-1">
                        {leagueAccessible ? (
                          <NavList items={NAV_LEAGUE} theme="club" onNavigate={() => setDrawerOpen(false)} isFutureSeason={isFutureSeason} />
                        ) : (
                          <p className="px-3 py-2 text-sm text-gray-400 italic">
                            📝 Remplis tes pronos pour accéder à ces vues
                          </p>
                        )}
                        <SwitchClubs
                          leagues={myLeagues}
                          currentId={currentLeague.league_id}
                          onSelect={(lg) => selectLeague({ league_id: lg.league_id, name: lg.name })}
                          onClose={() => setDrawerOpen(false)}
                        />
                      </div>
                    )}
                  </>
                ) : myLeagues.length === 0 ? (
                  <p className="px-3 py-2.5 rounded-lg text-sm text-gray-400 border border-dashed border-gray-300 text-center">
                    🏔️ Crée ou rejoins un ski club pour commencer
                  </p>
                ) : (
                  <>
                    <MobileSectionButton
                      theme="club"
                      label="Le Coin Ski Club"
                      open={mobileSection === "clubs"}
                      active={activeSection === "club"}
                      onClick={() => setMobileSection(mobileSection === "clubs" ? null : "clubs")}
                    />
                    {mobileSection === "clubs" && (
                      <div className="mt-1">
                        <ClubList
                          clubs={myLeagues}
                          onSelect={(lg) => { selectLeague({ league_id: lg.league_id, name: lg.name }); setDrawerOpen(false); }}
                        />
                        <Link href="/ligues" onClick={() => setDrawerOpen(false)} className={`${MENU_ROW} text-sm text-violet-700 hover:bg-gray-50`}>
                          ⚙️ Gérer mes ski clubs
                        </Link>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Comment jouer */}
              <div className="px-3 mt-3 pt-3 border-t border-gray-100">
                <Link
                  href="/reglement"
                  onClick={() => setDrawerOpen(false)}
                  className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm text-gray-600 hover:bg-gray-50"
                >
                  📘 Comment jouer
                </Link>
              </div>
            </div>

            {/* Footer : compte + déconnexion */}
            <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between gap-2">
              <Link
                href="/compte"
                onClick={() => setDrawerOpen(false)}
                className="flex items-center gap-2.5 min-w-0 pl-1 pr-3 py-1 rounded-full hover:bg-gray-100"
              >
                <Avatar name={user.username} size="w-8 h-8 text-sm" />
                <span className="text-sm font-medium text-gray-800 truncate">{user.username}</span>
              </Link>
              <button
                onClick={handleLogout}
                aria-label="Me déconnecter"
                title="Me déconnecter"
                className="p-2 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
              >
                <LogoutIcon />
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
