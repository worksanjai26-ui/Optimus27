import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { toCreasedNormals, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import {
  Zap,
  Shield,
  Trophy,
  Users,
  Calendar,
  ChevronLeft,
  ChevronRight,
  X,
  CheckCircle,
  Menu,
  Volume2,
  VolumeX,
  QrCode,
  Radio,
  Ticket,
  Home,
  MapPin,
  CalendarPlus,
  Award,
  Download,
  ScanLine,
  Youtube,
  Instagram,
  Linkedin,
  Phone,
  BedDouble,
  UtensilsCrossed
} from 'lucide-react';
import { peekSkipGate, clearSkipGate, openStaffPage, markEntered, siteStatus } from './siteSwitch';
import QRCode from 'qrcode';
import { CertLayout, cleanLayout, loadImg, drawOnTemplate, certificatesPdf, certificatePage, type CertPage } from './certificate';
import { listOverrides, listAnnouncements, addRegistration, recordVisit, Announcement, Overrides } from './adminData';
import {
  IDENTITY_DEMO, Profile, currentProfile, createProfile, signOutProfile, findProfile, qrPayload,
  isOptimusId, isCapsName, normalizeName, checkMember, MemberCheck, attendedEvents
} from './identity';
import {
  BACKEND_ENABLED, AuthUser, watchUser, signInWithGoogle, signOutUser, fetchMyProfile, createMyProfile,
  checkTeamMembers, submitRegistration, backendError, remoteOverrides, remoteAnnouncements, fetchMyPass, fetchQrToken,
  cachedProfile, cacheProfile, cachedQr, cacheQr, clearLocalSession, fetchMyStaff, type StaffInfo,
  claimCertificates, fetchCertificateTemplate, submitFeedback, type CertificateClaim, type FeedbackAnswers,
  fetchGallery, fetchGalleryPhoto, type GalleryItem,
  stayAnswer, submitStaySurvey, type StayStatus, foodAnswer, submitFoodSurvey, type FoodStatus
} from './backend';
import { EVENT_SCHEDULE, KIND_LABEL, PASS_QUOTA, type EventKind, type MyPassData } from './schedule';
// Public-folder files are served under the Vite base (the repo sub-path on GitHub Pages, '/' in dev).
const BASE =import.meta.env.BASE_URL;

/* ------------------------------------------------------------------ *
 *  OPTIMUS '27  —  National Level Techno Fest
 *  KPR Institute of Engineering and Technology
 *
 *  Leaders (factions) and the events grouped under each:
 *    BUMBLEBEE  → Hackathon                            (MAIN / FLAGSHIP)
 *    MEGATRON   → Paper / Project / Poster Presentation
 *    SHOCKWAVE  → Workshops
 *    RATCHET    → Non-Technical events
 * ------------------------------------------------------------------ */

// >>> Update this to the real fest start date/time when confirmed.
const EVENT_DATE = new Date('2027-02-05T09:00:00');
// Venue links used by the phone quick-info card and the footer.
const VENUE_MAP = 'https://www.google.com/maps/search/?api=1&query=11.0782,77.1386';
const FEST_ICS = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(
  'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//OPTIMUS 27//EN\r\nBEGIN:VEVENT\r\nUID:optimus27-fest@kpriet\r\nDTSTAMP:20270101T000000Z\r\nDTSTART;VALUE=DATE:20270205\r\nDTEND;VALUE=DATE:20270207\r\nSUMMARY:OPTIMUS \'27 - National Level Techno Fest\r\nLOCATION:KPR Institute of Engineering and Technology\\, Coimbatore\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
);

// Audio: the orchestrated Transformers theme looping in the background, plus one transformation
// clip. Browsers allow audio only after a user gesture, so playback starts on the ENTER click.
// Realistic vehicle models (glTF binary) dropped into public/models/ replace the code-built
// vehicle shells automatically; while a file is missing the code-built one is used.
// length: bumper-to-bumper size on stage. yaw: extra turn (radians) if a model faces backwards.
const VEHICLE_MODELS: Record<string, { src: string; length: number; yaw?: number }> = {
  bumblebee: { src: BASE + 'models/bumblebee-car.glb', length: 5.9 },
  megatron: { src: BASE + 'models/megatron-car.glb', length: 6.9 },
  ratchet: { src: BASE + 'models/ratchet-car.glb', length: 6.6 }
};

const MUSIC_SRC = BASE + 'music/theme.mp3';
// The theme file is mastered very quietly (about -36 dB RMS, peaks near 8%), so it runs through a
// Web Audio gain stage; MUSIC_VOLUME / MUSIC_DUCKED are the fader on top of that boost.
const MUSIC_GAIN = 6;
const MUSIC_VOLUME = 1;
const MUSIC_DUCKED = 0.35;
// The transformation clip is cropped at play time to its busiest stretch (from..to, seconds into
// the file) and starts `delay` seconds after the intro begins, so its big hit (~2.4s into the
// file) lands on the 3D lock-in impact at INTRO_LOCK = 3.5s.
const TRANSFORM_SFX = { src: BASE + 'sfx/transform.mp3', from: 0.6, to: 3.6, delay: 1.8, volume: 0.95 };

type VehicleKind = 'car' | 'truck' | 'tank' | 'ambulance';

class ThemeMusic {
  private el: HTMLAudioElement | null = null;
  private fade = 0;
  private target = MUSIC_VOLUME;
  private sfx: HTMLAudioElement | null = null;
  private sfxTimers: number[] = [];
  private ctx: AudioContext | null = null;
  muted = false;

  start() {
    if (!this.el) {
      this.el = new Audio(MUSIC_SRC);
      this.el.loop = true;
      this.el.preload = 'auto';
      this.el.volume = 0;
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        const boost = this.ctx.createGain();
        boost.gain.value = MUSIC_GAIN;
        this.ctx.createMediaElementSource(this.el).connect(boost);
        boost.connect(this.ctx.destination);
      }
    }
    if (this.ctx?.state === 'suspended') this.ctx.resume();
    if (!this.sfx) {
      this.sfx = new Audio(TRANSFORM_SFX.src);
      this.sfx.preload = 'auto';
    }
    if (!this.muted) this.play();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (m) {
      this.stopTransform();
      clearInterval(this.fade);
      this.el?.pause();
    } else if (this.el) {
      this.play();
    }
  }

  // Resume, easing the volume toward the current target (full or ducked) so changes never jump.
  private play() {
    const el = this.el!;
    if (this.ctx?.state === 'suspended') this.ctx.resume();
    el.play().catch(() => {});
    clearInterval(this.fade);
    this.fade = window.setInterval(() => {
      const d = this.target - el.volume;
      el.volume = Math.abs(d) <= 0.025 ? this.target : el.volume + Math.sign(d) * 0.025;
      if (el.volume === this.target) clearInterval(this.fade);
    }, 40);
  }

  private duck(v: number) {
    this.target = v;
    if (this.el && !this.muted) this.play();
  }

  // Cropped transformation clip with short fades; the music dips underneath it.
  playTransform() {
    if (this.muted) return;
    this.stopTransform();
    if (!this.sfx) {
      this.sfx = new Audio(TRANSFORM_SFX.src);
      this.sfx.preload = 'auto';
    }
    const fx = this.sfx;
    const len = TRANSFORM_SFX.to - TRANSFORM_SFX.from;
    this.sfxTimers.push(window.setTimeout(() => {
      if (this.muted) return;
      fx.currentTime = TRANSFORM_SFX.from;
      fx.volume = 0;
      fx.play().catch(() => {});
      this.duck(MUSIC_DUCKED);
      const ramp = window.setInterval(() => {
        const elapsed = fx.currentTime - TRANSFORM_SFX.from;
        const fadeIn = Math.min(1, elapsed / 0.15);
        const fadeOut = Math.min(1, Math.max(0, (len - elapsed) / 0.6));
        fx.volume = Math.max(0, TRANSFORM_SFX.volume * Math.min(fadeIn, fadeOut));
        if (elapsed >= len) this.stopTransform();
      }, 30);
      this.sfxTimers.push(ramp);
    }, TRANSFORM_SFX.delay * 1000));
  }

  private stopTransform() {
    this.sfxTimers.forEach((id) => {
      clearTimeout(id);
      clearInterval(id);
    });
    this.sfxTimers = [];
    this.sfx?.pause();
    if (this.target !== MUSIC_VOLUME) this.duck(MUSIC_VOLUME);
  }

  shutdown() {
    this.muted = true;
    this.stopTransform();
    clearInterval(this.fade);
    [this.el, this.sfx].forEach((a) => {
      if (!a) return;
      a.pause();
      a.removeAttribute('src');
      a.load();
    });
    this.el = null;
    this.sfx = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
const audioFX = new ThemeMusic();
// A dev hot-reload re-runs this module; stop the previous player so it can't keep playing.
(import.meta as { hot?: { dispose: (cb: () => void) => void } }).hot?.dispose(() => audioFX.shutdown());

/* ============================ THEME TOKENS ======================== */
type ThemeKey = 'amber' | 'rose' | 'purple' | 'cyan';

export const THEME: Record<ThemeKey, {
  text: string; ring: string; glow: string; chip: string;
  btn: string; grad: string; dot: string; hoverText: string;
  titleGrad: string;   // arena heading: white fading into the theme colour
}> = {
  amber: {
    text: 'text-amber-400', hoverText: 'group-hover:text-amber-400',
    ring: 'border-amber-500/50', glow: 'shadow-[0_0_45px_rgba(250,204,21,0.28)]',
    chip: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    btn: 'tfb-c bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-black',
    grad: 'from-amber-300 via-yellow-400 to-amber-500', dot: 'bg-amber-400',
    titleGrad: 'from-slate-200 via-amber-400 to-yellow-500'
  },
  // Megatron: Decepticon red
  rose: {
    text: 'text-red-500', hoverText: 'group-hover:text-red-500',
    ring: 'border-red-500/50', glow: 'shadow-[0_0_45px_rgba(239,68,68,0.3)]',
    chip: 'bg-red-500/15 text-red-300 border-red-500/40',
    btn: 'tfb-c bg-gradient-to-r from-red-600 via-red-500 to-red-500 hover:from-red-500 hover:to-red-400 text-black',
    grad: 'from-slate-200 via-red-400 to-red-600', dot: 'bg-red-500',
    titleGrad: 'from-slate-200 via-red-400 to-red-600'
  },
  // Shockwave: purple
  purple: {
    text: 'text-purple-400', hoverText: 'group-hover:text-purple-400',
    ring: 'border-purple-500/50', glow: 'shadow-[0_0_45px_rgba(168,85,247,0.3)]',
    chip: 'bg-purple-500/15 text-purple-300 border-purple-500/40',
    btn: 'tfb-c bg-gradient-to-r from-purple-500 via-purple-400 to-violet-500 hover:from-purple-400 hover:to-violet-400 text-black',
    grad: 'from-purple-400 via-purple-500 to-violet-600', dot: 'bg-purple-500',
    titleGrad: 'from-slate-200 via-purple-400 to-violet-500'
  },
  // Ratchet: blue
  cyan: {
    text: 'text-blue-400', hoverText: 'group-hover:text-blue-400',
    ring: 'border-blue-500/50', glow: 'shadow-[0_0_45px_rgba(59,130,246,0.3)]',
    chip: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
    btn: 'tfb-c bg-gradient-to-r from-blue-500 via-sky-400 to-blue-500 hover:from-blue-400 hover:to-sky-400 text-black',
    grad: 'from-blue-300 via-blue-500 to-indigo-500', dot: 'bg-blue-500',
    titleGrad: 'from-slate-200 via-blue-400 to-indigo-500'
  }
};

/* ============================ THEMED CURSOR ======================= */
const CURSOR_HEX: Record<ThemeKey, string> = {
  amber: '#f5c518',
  rose: '#ef4444',
  purple: '#a855f7',
  cyan: '#3b82f6'
};

// Targeting-reticle cursor tinted to the active faction; a "locked" bracket
// variant marks clickable elements. Returns a <style> body applied globally.
const buildCursorCss = (hex: string) => {
  const uri = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
  const reticle =
    `<svg xmlns='http://www.w3.org/2000/svg' width='30' height='30' viewBox='0 0 30 30'>` +
    `<g fill='none' stroke='#000' stroke-opacity='0.5' stroke-width='3.5' stroke-linecap='round'>` +
    `<circle cx='15' cy='15' r='8'/><path d='M15 3v3M15 24v3M3 15h3M24 15h3'/></g>` +
    `<g fill='none' stroke='${hex}' stroke-width='1.6' stroke-linecap='round'>` +
    `<circle cx='15' cy='15' r='8'/><path d='M15 3v3M15 24v3M3 15h3M24 15h3'/></g>` +
    `<circle cx='15' cy='15' r='1.7' fill='${hex}'/></svg>`;
  const locked =
    `<svg xmlns='http://www.w3.org/2000/svg' width='34' height='34' viewBox='0 0 34 34'>` +
    `<g fill='none' stroke='#000' stroke-opacity='0.5' stroke-width='4' stroke-linecap='round'>` +
    `<path d='M7 12V7h5M27 12V7h-5M7 22v5h5M27 22v5h-5'/></g>` +
    `<g fill='none' stroke='${hex}' stroke-width='2' stroke-linecap='round'>` +
    `<path d='M7 12V7h5M27 12V7h-5M7 22v5h5M27 22v5h-5'/></g>` +
    `<circle cx='17' cy='17' r='2' fill='${hex}'/>` +
    `<circle cx='17' cy='17' r='6' fill='none' stroke='${hex}' stroke-opacity='0.75' stroke-width='1.4'/></svg>`;
  return (
    `*,*::before,*::after{cursor:url("${uri(reticle)}") 15 15, auto;}` +
    `a,button,[role='button'],select,summary,canvas,label[for]{cursor:url("${uri(locked)}") 17 17, pointer;}` +
    `input:not([type='button']):not([type='submit']):not([type='checkbox']):not([type='radio']),textarea{cursor:text;}`
  );
};

/* ============================ HERO DATA =========================== */
export type EventItem = {
  id: string; title: string;
  tag: string;            // the event's domain, shown in its facts strip
  team: string; prize: string;
  desc: string; rules: string[]; placeholder?: boolean;
  coordinators?: Contact[];   // student coordinators of this event (hackathon 4, others 2), set from the admin panel
  venue?: string;             // where it runs, set from the admin panel; until then the site says it is to be announced
  split?: number[];       // 1st / 2nd / 3rd prize, in rupees
  extra?: { label: string; value: string }[];   // more facts (duration, format …)
};
export type Hero = {
  key: string; name: string; role: string; faction: 'AUTOBOT' | 'DECEPTICON';
  tagline: string; lore: string; theme: ThemeKey; kind: 'main' | 'standard';
  colors: { primary: number; secondary: number; metal: number; visor: number; glow: number };
  features: {
    twinEyes?: boolean; singleEye?: boolean; horns?: boolean; doorWings?: boolean; cannon?: boolean; medicCross?: boolean;
    wheels?: boolean; stripes?: boolean; headlights?: boolean; spikes?: boolean; lightBar?: boolean; tallAntennae?: boolean; earHorns?: boolean;
  };
  // y lifts a hero onto a raised dais at its roster position.
  layout: { x: number; z: number; scale: number; y?: number };
  vehicle: VehicleKind;
  prizePool?: number;   // total across the leader's events, in rupees
  events: EventItem[];
};

export const HEROES: Hero[] = [
  {
    key: 'bumblebee',
    name: 'BUMBLEBEE',
    role: 'THE SCOUT',
    faction: 'AUTOBOT',
    tagline: 'The Flagship Hackathon',
    lore: 'The scout who never stops moving. Quick, fearless and impossible to wear down, Bumblebee is always first into the fight and the last to leave it — the same spirit that keeps a team building through the night until the idea finally works.',
    theme: 'amber',
    kind: 'main',
    colors: { primary: 0xe0a812, secondary: 0x111317, metal: 0x3d424a, visor: 0x4cc3ff, glow: 0xffb21e },
    vehicle: 'car',
    features: { twinEyes: true, doorWings: true, wheels: true, stripes: true, headlights: true, earHorns: true },
    layout: { x: 7.6, z: -2.4, scale: 1.36 },
    prizePool: 60000,
    events: [
      {
        id: 'hackathon',
        title: 'BUMBLEBEE HACKATHON',
        tag: 'AI / ML · Web & App · IoT & Hardware · Open Innovation',
        team: '3 – 4 Members + Mentor (optional)',
        prize: '₹60,000',
        split: [30000, 20000, 10000],
        extra: [
          { label: 'Duration', value: '24 Hours · Non-stop' },
          { label: 'Dates', value: 'Feb 5 – 6, 2027' },
          { label: 'Format', value: 'Screening → Build → Demo' },
          { label: 'Support', value: 'Mentors all night' },
          { label: 'Meals', value: '₹100 · Lunch, dinner & breakfast' },
          { label: 'Refreshments', value: 'Day & night' },
          { label: 'Wi-Fi', value: 'Provided' },
          { label: 'Prize winners', value: 'Internship opportunities' }
        ],
        desc: 'The national-level flagship of OPTIMUS \'27. Pick a domain track and take an idea to a working product in 24 non-stop hours — mentors are on the floor through the night, checkpoints keep every team on course, and the best builds face the jury in a final live demo and pitch.',
        rules: [
          'Bring your own laptops and dev kits',
          'Fresh code only — no pre-built projects',
          'Round-based judging with a final live demo & pitch'
        ]
      }
    ]
  },
  {
    key: 'megatron',
    name: 'MEGATRON',
    role: 'THE WARLORD',
    faction: 'DECEPTICON',
    tagline: 'The Presentation Arena',
    lore: 'Ruthless, commanding, absolute. Megatron rules the arena where knowledge is the weapon — step up and defend your research, your build and your ideas before the panel.',
    theme: 'rose',
    kind: 'standard',
    colors: { primary: 0x737b89, secondary: 0x2c3039, metal: 0x9aa1ac, visor: 0xff2a1f, glow: 0xff3b24 },   // gunmetal (darker than Ratchet's white)
    vehicle: 'truck',
    features: { twinEyes: true, horns: true, cannon: true, spikes: true },
    layout: { x: -7.6, z: -2.4, scale: 1.3 },
    prizePool: 40000,
    events: [
      {
        id: 'paper',
        title: 'PAPER PRESENTATION',
        tag: 'Technical Research',
        team: '2 – 3 Members',
        prize: '₹10,000',
        split: [5000, 3000, 2000],
        desc: 'Present your original research or technical paper to an expert panel. Judged on originality, depth and how well you explain and defend your work.',
        rules: [
          'Original research or technical work only',
          '5-minute presentation + Q&A',
          'Plagiarism check enforced'
        ]
      },
      {
        id: 'project',
        title: 'PROJECT PRESENTATION',
        tag: 'Technical Prototype · Working Model',
        team: '2 – 3 Members',
        prize: '₹10,000',
        split: [5000, 3000, 2000],
        desc: 'Bring a working model or prototype and demo it live. Walk the judges through the problem, your build and its real-world impact.',
        rules: [
          'Working model / prototype preferred',
          'Live demonstration + viva',
          'Poster or slide support allowed'
        ]
      },
      {
        id: 'poster',
        title: 'POSTER PRESENTATION',
        tag: 'Technical Visual · Poster Design',
        team: '2 – 3 Members',
        prize: '₹10,000',
        split: [5000, 3000, 2000],
        desc: 'Tell a complete technical story on a single poster, then walk the judges through it. Clarity, creativity and depth of concept carry the most weight.',
        rules: [
          'Single poster (A1 / as specified)',
          '5-minute walkthrough to judges',
          'Bring a printed copy on the day'
        ]
      },
      {
        id: 'presentation-4',
        title: 'PITCH PRESENTATION',
        tag: 'Startup & Business Pitch',
        team: '2 – 3 Members',
        prize: '₹10,000',
        split: [5000, 3000, 2000],
        desc: 'Pitch a startup or product idea to the panel. Cover the problem, market, solution and business model in a tight, timed pitch.',
        rules: ['5-minute pitch', 'A short, focused pitch deck: problem, solution, market and business model', 'Prototype or mock-ups welcome']
      }
    ]
  },
  {
    key: 'shockwave',
    name: 'SHOCKWAVE',
    role: 'THE LOGICIAN',
    faction: 'DECEPTICON',
    tagline: 'Hands-on Workshops',
    lore: 'Pure logic, zero emotion. Shockwave runs the labs where raw skill is engineered — hands-on workshops led by industry mentors, ending with a certification.',
    theme: 'purple',
    kind: 'standard',
    colors: { primary: 0x6a46c4, secondary: 0x2c2552, metal: 0x838a96, visor: 0xe25cff, glow: 0xc44dff },
    vehicle: 'tank',
    features: { singleEye: true, cannon: true, tallAntennae: true },
    layout: { x: 17.5, z: -10, scale: 1.24, y: 2.0 },   // far right, on a dais
    events: [
      {
        id: 'workshop-core',
        title: 'AUGMENTX',
        tag: 'AR / VR · Hands-on Augmented Reality',
        team: 'Individual',
        prize: 'Certificate of Completion',
        extra: [
          { label: 'Day', value: 'Day 1 · Feb 5' },
          { label: 'Resource person', value: 'Mr. MUNIRATHINAM T, Assistant Professor' }
        ],
        desc: 'A hands-on augmented reality workshop: build AR experiences step by step with live exercises, from the basics of AR / VR to a working demo you take home. Beginner friendly, with a certificate on completion.',
        rules: [
          'Bring your own laptop',
          'Limited seats',
          'Certificate on full attendance'
        ]
      },
      {
        id: 'workshop-track-2',
        title: 'CYBERMOTION',
        tag: 'Cyber Security in Autonomous Vehicles',
        team: 'Individual',
        prize: 'Certificate of Completion',
        extra: [
          { label: 'Day', value: 'Day 2 · Feb 6' },
          { label: 'Resource person', value: 'Dr. VISHNU KUMAR K, Professor' }
        ],
        desc: 'How self-driving and connected vehicles are attacked and defended: the threats to their sensors, networks and control systems, and the security practices that keep them safe on the road. Hands-on, with a certificate on completion.',
        rules: ['Bring your own laptop', 'Limited seats', 'Certificate on full attendance']
      }
    ]
  },
  {
    key: 'ratchet',
    name: 'RATCHET',
    role: 'THE MEDIC',
    faction: 'AUTOBOT',
    tagline: 'The Non-Technical Zone',
    lore: 'The steady hand that keeps the team alive. Ratchet holds the lighter side of the fest — the non-technical events where creativity, reflexes and fun take the stage.',
    theme: 'cyan',
    kind: 'standard',
    colors: { primary: 0xf4f7fa, secondary: 0xd8121c, metal: 0x8a929c, visor: 0x3fe0ff, glow: 0x3fe0ff },   // medic white + red
    vehicle: 'ambulance',
    features: { twinEyes: true, medicCross: true, wheels: true, lightBar: true },
    layout: { x: -17.5, z: -10, scale: 1.24, y: 2.0 },   // far left, on a dais
    prizePool: 9000,
    events: [
      {
        id: 'photography',
        title: 'PHOTOGRAPHY',
        tag: 'Creative · Photography',
        team: 'Individual',
        prize: '₹3,000',
        split: [1500, 1000, 500],
        desc: 'Capture the spirit of OPTIMUS \'27 through your lens — a photo series shot on the fest floor. Judged on storytelling, composition and creativity.',
        rules: ['Original content shot during the fest', 'Phones and cameras both allowed', 'Submit before the deadline on the day']
      },
      {
        id: 'gaming',
        title: 'GAMING ARENA',
        tag: 'E-Sports · Battle Royale',
        team: 'Solo / Squad',
        prize: '₹3,000',
        split: [1500, 1000, 500],
        desc: 'Drop in, loot up and be the last one standing. Classic battle royale matches run through the day, with placement and kills deciding the leaderboard and the final match played live on the big screen.',
        rules: ['Bring your own device', 'Classic battle royale (BR) matches', 'Fair play — cheating disqualifies the team']
      },
      {
        id: 'quiz-fun',   // id kept from the earlier quiz event: bookings, attendance and QR codes refer to it
        title: 'IPL AUCTION',
        tag: 'Cricket Mock Auction',
        team: 'Teams of 3',
        prize: '₹3,000',
        split: [1500, 1000, 500],
        extra: [
          { label: 'Format', value: 'Live mock auction' },
          { label: 'Purse', value: 'Virtual, equal for every franchise' },
          { label: 'Squad size', value: '20 players' },
          { label: 'Overseas limit', value: '6 players' }
        ],
        desc: 'Step into the owner\'s seat. Each team runs an IPL franchise with a virtual purse, bids live against rival owners for real cricketers and builds the strongest squad within the rules. Cricket knowledge, strategy and nerve under the hammer win it.',
        rules: [
          'Every franchise starts with the same virtual purse',
          'Build a squad of 20 players, with at most 6 overseas players',
          'Squads are rated on balance and value — the strongest squad wins'
        ]
      }
    ]
  }
];

const heroByKey = (k: string | null) => HEROES.find((h) => h.key === k) || null;

// Header jumps (PASSES, LEADERS, MEET THE LEADERS): straight to the section, no glide through the page in
// between. The section's content then fades up briefly, so the jump reads as arriving on a new page.
let jumpSeq = 0;   // the latest header jump: an earlier jump's follow-up checks stand down when a new one starts
const jumpTo = (el: HTMLElement | null, offset?: number) => {
  if (!el) return;
  const seq = ++jumpSeq;
  sceneGate.glide = false;
  sceneGate.gliding = false;
  const margin = offset ?? (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
  // The section's place in the page from its layout (offsetTop), not getBoundingClientRect: the arrival fade below
  // slides the section up 18px, and reading its moving box made the checks "correct" the scroll mid-slide (a jerk).
  const layoutTop = () => { let y = 0; for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop; return y; };
  const target = () => Math.max(0, layoutTop() - margin);
  const go = () => window.scrollTo({ top: target(), behavior: 'instant' as ScrollBehavior });
  go();
  // Hold the landing for a moment: a scroll still running from an earlier tap, or a section above settling its
  // height, would otherwise leave the page short of (or past) the section. The visitor's own scrolling wins.
  let mine = true;
  const yours = () => { mine = false; };
  const opts = { passive: true, once: true } as AddEventListenerOptions;
  window.addEventListener('wheel', yours, opts);
  window.addEventListener('touchstart', yours, opts);
  window.addEventListener('keydown', yours, opts);
  const check = () => { if (mine && seq === jumpSeq && el.isConnected && Math.abs(window.scrollY - target()) > 2) go(); };
  requestAnimationFrame(() => requestAnimationFrame(check));
  window.setTimeout(check, 180);
  window.setTimeout(() => {
    check();
    window.removeEventListener('wheel', yours);
    window.removeEventListener('touchstart', yours);
    window.removeEventListener('keydown', yours);
  }, 450);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = el.querySelector<HTMLElement>('[data-jump-in]') ?? el;
  box.classList.remove('jump-in');
  void box.offsetWidth;   // restart the animation
  box.classList.add('jump-in');
  window.setTimeout(() => box.classList.remove('jump-in'), 600);
};

type ThemeTok = (typeof THEME)[ThemeKey];
// Theme colour as hex, for glows (inline styles can't use Tailwind classes).
const hexOf = (t: ThemeTok) => CURSOR_HEX[(Object.keys(THEME) as ThemeKey[]).find((k) => THEME[k] === t) ?? 'amber'];

/* HUD boxes: the techno-fest page's DATES panel (gold-to-cyan edge, chamfered corners, cyan label with a
   diamond, big condensed value, gold sub-line, segment bar) as the one box style for event information. */
function HudBox({ label, children, className = '', inner = '', big = false, style }: {
  label?: React.ReactNode; children?: React.ReactNode; className?: string; inner?: string; big?: boolean; style?: React.CSSProperties;
}) {
  return (
    <div className={`hud-box ${big ? 'hud-box-lg' : ''} ${className}`} style={style}>
      <div className={`hud-box-in ${inner}`}>
        {label && <HudLabel>{label}</HudLabel>}
        {children}
      </div>
    </div>
  );
}
const HudLabel = ({ children }: { children: React.ReactNode }) => (
  <div className="hud-lbl"><span className="hud-dia" aria-hidden="true" />{children}</div>
);
// Five-segment bar; `on` segments lit (gold).
// `of` segments in all (5 unless given), the first `on` lit (gold).
const HudBar = ({ on, of = 5, className = '' }: { on: number; of?: number; className?: string }) => (
  <div className={`hud-seg ${className}`} aria-hidden="true">
    {Array.from({ length: of }, (_, b) => <span key={b} className={b < on ? 'is-on' : ''} />)}
  </div>
);

// Splits a fact into a big value and a small gold sub-line: "24 Hours · Non-stop" → 24 Hours / NON-STOP,
// "2 – 3 Members" → 2 – 3 / MEMBERS, "Dr. X, Professor" → Dr. X / PROFESSOR.
const splitFact = (v: string): { value: string; sub?: string } => {
  const dot = v.split(' · ');
  if (dot.length > 1) return { value: dot[0], sub: dot.slice(1).join(' · ') };
  const num = v.match(/^([\d][\d\s–-]*)\s+(.+)$/);
  if (num) return { value: num[1].trim(), sub: num[2] };
  const comma = v.split(', ');
  if (comma.length > 1) return { value: comma[0], sub: comma.slice(1).join(', ') };
  return { value: v };
};
const DAY_LABEL = (id: string): { value: string; sub: string } | null => {
  const s = EVENT_SCHEDULE[id];
  if (!s) return null;
  if (s.kind === 'hackathon') return { value: 'Day 1 – 2', sub: 'Feb 5 – 6' };
  return { value: `Day ${s.day + 1}`, sub: s.day ? 'Feb 6' : 'Feb 5' };
};
// When an event runs, from the published timetable (the Timeline section's schedules): technical events from
// 10 AM, the workshop 11:30 AM – 1 PM, non-technical events from 2 PM, the hackathon 10 AM Feb 5 to 11 AM Feb 6.
// An event whose admin-set facts already give a 'Time' keeps that instead.
const TIME_BY_KIND: Record<EventKind, { value: string; sub: string }> = {
  presentation: { value: '10:00 AM', sub: 'onwards' },
  workshop: { value: '11:30 AM', sub: 'to 1:00 PM' },
  nontech: { value: '2:00 PM', sub: 'onwards' },
  hackathon: { value: '10:00 AM', sub: 'Feb 5 to 11 AM Feb 6' }
};
const TIME_LABEL = (id: string) => { const s = EVENT_SCHEDULE[id]; return s ? TIME_BY_KIND[s.kind] : null; };
// Where an event runs: the venue set in the admin panel ("Hall · Block" shows the block underneath), or a note
// that it is coming.
const venueFact = (ev: EventItem): { label: string; value: string; sub?: string } => {
  const v = typeof ev.venue === 'string' ? ev.venue.trim() : '';
  if (!v) return { label: 'Venue', value: 'To be announced', sub: 'Updated soon' };
  const [value, ...rest] = v.split(' · ');
  return { label: 'Venue', value, ...(rest.length ? { sub: rest.join(' · ') } : {}) };
};
// The venue as one line, for the Time & venue box.
const venueLine = (ev: EventItem) => (typeof ev.venue === 'string' && ev.venue.trim() ? ev.venue.trim() : 'Venue to be announced');
type EventFact = { label: string; value: string; sub?: string; place?: string };
// The facts of an event, as label / value / sub: its day, time and venue (one box), team size and any extra facts
// (duration, format …).
const eventFacts = (ev: EventItem): EventFact[] => {
  const day = DAY_LABEL(ev.id);
  const time = (ev.extra ?? []).some((f) => /^tim(e|ing)$/i.test(f.label)) ? null : TIME_LABEL(ev.id);
  return [
    ...(day ? [{ label: 'Day', ...day }] : []),
    ...(time ? [{ label: 'Time & venue', ...time, place: venueLine(ev) }] : [venueFact(ev)]),
    { label: 'Team', ...splitFact(ev.team) },
    ...(ev.extra ?? []).filter((f) => f.label !== 'Dates' && f.label !== 'Day').map((f) => ({ label: f.label, ...splitFact(f.value) }))
  ];
};

// A prize amount that counts up from ₹0 when it scrolls into view (and rises into place as it does), like a
// scoreboard settling on the final figure. Writes the text directly each frame, so nothing else re-renders.
// Each amount (named by `id`) counts up once per visit: the first time it is seen after the site is opened. Scrolling
// back, switching pages or coming back from the admin panel / scanner shows the final figure (no replay).
const countedUp = new Set<string>();
const markCounted = (id: string) => { countedUp.add(id); };
function CountUp({ id, value, delay = 0, dur = 800 }: { id: string; value: number; delay?: number; dur?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (countedUp.has(id) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = inr(value); el.classList.add('cu-on'); return; }
    let raf = 0, timer = 0;
    el.textContent = inr(0);
    const run = () => {
      markCounted(id);
      el.classList.add('cu-on');
      const t0 = performance.now();
      const tick = (now: number) => {
        const p = Math.min((now - t0) / dur, 1);
        el.textContent = inr(Math.round(value * (1 - Math.pow(1 - p, 3))));   // easeOutCubic
        if (p < 1) raf = requestAnimationFrame(tick); else el.textContent = inr(value);
      };
      raf = requestAnimationFrame(tick);
      timer = window.setTimeout(() => { el.textContent = inr(value); }, dur + delay + 600);   // if frames are throttled
    };
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); timer = window.setTimeout(run, delay); }
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [id, value, delay, dur]);
  return <span ref={ref} className="cu">{inr(value)}</span>;
}

// The event's prize: the pool as a big readout with the 1st / 2nd / 3rd split, each with its own bar;
// workshops (no cash prize) show the certificate instead.
function EventPrize({ ev, compact = false }: { ev: EventItem; compact?: boolean }) {
  const cash = ev.prize.startsWith('₹');
  const max = ev.split ? Math.max(...ev.split) : 1;
  return (
    <HudBox label={cash ? 'Prize pool' : 'Reward'} inner={compact ? 'px-4 py-3.5' : 'px-5 py-5'} className={compact ? 'mt-2.5' : ''}>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex items-baseline gap-x-2 gap-y-1 flex-wrap min-w-0">
          <span className={`hud-val ${compact ? 'text-3xl sm:text-4xl' : 'text-5xl'}`}>{cash ? <CountUp id={`ev:${ev.id}:pool`} value={Number(ev.prize.replace(/[^\d]/g, ''))} /> : 'Certificate'}</span>
          <span className="hud-sub">{cash ? 'Total' : 'Of completion'}</span>
        </div>
        {cash && ev.split && (
          <div className="flex gap-4 sm:gap-5">
            {ev.split.map((amt, k) => (
              <div key={k} className="min-w-[4.2rem]">
                <span className="hud-rank">{['1st', '2nd', '3rd'][k]}</span>
                <span className={`block text-sm sm:text-base font-black ${['pz-gold', 'pz-silver', 'pz-bronze'][k]}`}><CountUp id={`ev:${ev.id}:${k}`} value={amt} delay={80 + k * 70} /></span>
                <HudBar on={Math.max(1, Math.round((amt / max) * 5))} className="mt-1.5" />
              </div>
            ))}
          </div>
        )}
      </div>
      {!(cash && ev.split) && <HudBar on={5} className="mt-3" />}
    </HudBox>
  );
}

// An event's full briefing, shown on its leader's page under the stage: header, a row of fact readouts,
// the brief and rules on the left, prize, passes and the way in on the right.
function EventBriefing({ ev, leader, btn, onRegister }: { ev: EventItem; leader: Hero; btn: string; onRegister: () => void }) {
  const kind = KIND_LABEL[EVENT_SCHEDULE[ev.id]?.kind ?? 'nontech'];
  const cash = ev.prize.startsWith('₹');
  // Workshops: the reward joins the fact row and the resource person takes its place on the right.
  const resource = ev.extra?.find((f) => f.label === 'Resource person');
  const facts: EventFact[] = [
    ...eventFacts(ev).filter((f) => f.label !== 'Resource person'),
    ...(cash ? [] : [{ label: 'Reward', value: 'Certificate', sub: 'Of completion' }])
  ];
  // one bar segment per fact box: the first box lights one, the next two, and so on
  const boxes = facts.length + (resource ? 1 : 0);
  return (
    <div>
      <div className="space-y-2">
        <HudLabel>{leader.name} · {kind}</HudLabel>
        <h3 className="hud-title text-4xl sm:text-6xl">{ev.title}</h3>
        <p className="text-sm sm:text-base font-semibold text-amber-300">{ev.tag}</p>
      </div>

      {/* Key facts as a row of readouts. They wrap like words, and every box grows, so a row that is not full
          (one box left over on a phone, three of five on a laptop) still runs from edge to edge. */}
      <div className="mt-6 flex flex-wrap gap-3">
        {facts.map((f, k) => (
          <HudBox key={f.label} label={f.label} inner="px-4 py-3.5 flex flex-col" className={`brief-fact ${f.value.length > 12 ? 'brief-fact-wide' : ''}`}>
            <div className="mt-2 flex items-baseline gap-2 flex-wrap">
              <span className={`hud-val ${f.value.length > 12 ? 'text-lg sm:text-xl' : 'text-2xl sm:text-[1.7rem]'}`}>{f.value}</span>
              {f.sub && <span className="hud-sub">{f.sub}</span>}
            </div>
            {f.place && <div className="hud-place"><MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />{f.place}</div>}
            <HudBar on={k + 1} of={boxes} className="mt-auto pt-3" />
          </HudBox>
        ))}
      </div>

      <div className="mt-3 grid md:grid-cols-5 gap-3">
        {/* Left: the brief and the rules */}
        <div className="md:col-span-3 flex flex-col gap-3 min-w-0">
          <HudBox label="Mission brief" inner="px-5 py-4">
            <p className="mt-2 text-slate-300 text-sm sm:text-[15px] leading-relaxed">{ev.desc}</p>
          </HudBox>
          <HudBox label="Rules & protocols" inner="px-5 py-4" className="flex-1">
            <ol className="mt-3 space-y-2.5">
              {ev.rules.map((r, n) => (
                <li key={n} className="flex items-start gap-3 text-sm text-slate-200">
                  <span className="hud-num">{String(n + 1).padStart(2, '0')}</span>
                  <span className="leading-snug pt-px">{r}</span>
                </li>
              ))}
            </ol>
          </HudBox>
        </div>
        {/* Right: what is at stake, which passes cover it, and the way in */}
        <div className="md:col-span-2 flex flex-col gap-3 min-w-0">
          {cash ? <EventPrize ev={ev} /> : resource && (() => {
            const r = splitFact(resource.value);
            return (
              <HudBox label="Resource person" inner="px-5 py-5">
                <div className="mt-2 hud-val text-3xl sm:text-4xl">{r.value}</div>
                {r.sub && <div className="mt-2 hud-sub">{r.sub}</div>}
                <HudBar on={boxes} of={boxes} className="mt-3" />
              </HudBox>
            );
          })()}
          <HudBox label="Included in" inner="px-5 py-4">
            <div className="mt-3 flex flex-wrap gap-2">
              {passesFor(ev).map((p) => (
                <span key={p.id} className="pass-key" style={{ ['--c' as string]: CURSOR_HEX[p.theme] }}>
                  <i aria-hidden="true" />{p.name}<b>{inr(p.price)}</b>
                </span>
              ))}
            </div>
          </HudBox>
          {/* Event coordinators, set in the admin panel (Events tab); until then the box says they are coming */}
          <HudBox label="Event coordinators" inner="px-5 py-4">
            {ev.coordinators?.length
              ? <div className="mt-3"><ContactList people={ev.coordinators} accent="text-amber-300" /></div>
              : <div className="mt-2.5 flex items-center gap-2.5 text-sm text-slate-300"><Phone className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />Contact details will be updated soon.</div>}
          </HudBox>
          <button onClick={onRegister} className={`w-full py-4 ${btn} font-black tracking-widest uppercase shadow-lg text-xs md:mt-auto`}>
            GET A PASS FOR THIS EVENT
          </button>
        </div>
      </div>
    </div>
  );
}

// When a leader's events run: both days for the hackathon, else the days its events fall on.
const leaderWhen = (h: Hero) => {
  if (h.events.some((e) => EVENT_SCHEDULE[e.id]?.kind === 'hackathon')) return { value: 'Feb 5 – 6', sub: '24 hours' };
  const days = [...new Set(h.events.map((e) => EVENT_SCHEDULE[e.id]?.day).filter((d) => d !== undefined))].sort();
  if (days.length === 1) return { value: days[0] ? 'Feb 6' : 'Feb 5', sub: `Day ${days[0]! + 1}` };
  return { value: 'Feb 5 – 6', sub: 'Day 1 & 2' };
};

// Arena intel, beside the robot on a leader page: an energon reactor dial (the prize pool at its core, one
// glowing arc per event, gold for Day 1 and cyan for Day 2, inside a slowly turning tick ring) above the
// events grouped by day. Pointing at an event lights its arc; choosing one opens its briefing.
const INTEL_DAY_COL = ['#facc15', '#22d3ee'];
function ArenaIntel({ hero, events, onPick }: { hero: Hero; events: EventItem[]; onPick: (i: number) => void }) {
  const [hot, setHot] = useState<number | null>(null);
  const cash = !!hero.prizePool;
  const when = leaderWhen(hero);
  const dayOf = (ev: EventItem) => (EVENT_SCHEDULE[ev.id]?.kind === 'hackathon' ? -1 : EVENT_SCHEDULE[ev.id]?.day ?? 0);
  const colOf = (ev: EventItem) => INTEL_DAY_COL[Math.max(0, dayOf(ev))];
  // arcs: one per event round the dial, with small gaps between them
  const R = 92, C = 110, GAP = events.length > 1 ? 7 : 0;
  const span = 360 / events.length;
  const pt = (deg: number, r = R) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`;
  };
  const arc = (i: number) => {
    if (events.length === 1) return `M ${pt(0)} A ${R} ${R} 0 1 1 ${pt(359.99)}`;
    const a0 = i * span + GAP / 2, a1 = (i + 1) * span - GAP / 2;
    return `M ${pt(a0)} A ${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(a1)}`;
  };
  // events grouped by day (the list is already in day order)
  const groups: { key: number; items: { ev: EventItem; i: number }[] }[] = [];
  events.forEach((ev, i) => {
    const d = dayOf(ev);
    const g = groups.find((x) => x.key === d);
    if (g) g.items.push({ ev, i }); else groups.push({ key: d, items: [{ ev, i }] });
  });
  const groupLabel = (d: number) => (d < 0 ? 'Day 1 – 2 · Feb 5 – 6' : d ? 'Day 2 · Feb 6' : 'Day 1 · Feb 5');
  return (
    <div className="intel" onMouseLeave={() => setHot(null)}>
      <div className="flex items-center gap-3">
        <HudLabel>Arena intel</HudLabel>
        <span className="flex-1 h-px bg-gradient-to-r from-cyan-400/50 to-transparent" />
      </div>

      {/* Reactor dial */}
      <div className="intel-dial">
        <svg viewBox="0 0 220 220" className="absolute inset-0 w-full h-full overflow-visible" aria-hidden="true">
          <g className="intel-ticks">
            {Array.from({ length: 60 }, (_, k) => (
              <line key={k} x1={C} y1={C - 108} x2={C} y2={C - (k % 5 ? 104 : 100)} transform={`rotate(${k * 6} ${C} ${C})`}
                stroke={k % 5 ? 'rgba(148,163,184,.35)' : 'rgba(250,204,21,.7)'} strokeWidth={k % 5 ? 1 : 1.6} />
            ))}
          </g>
          <circle cx={C} cy={C} r={R} fill="none" stroke="rgba(51,65,85,.55)" strokeWidth="10" />
          {events.map((ev, i) => (
            <path key={ev.id} d={arc(i)} fill="none" stroke={colOf(ev)} strokeWidth={hot === i ? 14 : 10}
              className={`intel-arc ${hot === null || hot === i ? 'is-lit' : ''}`} style={{ ['--ac' as string]: colOf(ev) }} />
          ))}
          <circle cx={C} cy={C} r="74" fill="none" stroke="rgba(34,211,238,.25)" strokeWidth="1" strokeDasharray="2 5" className="intel-inner" />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          {hot !== null ? (
            <>
              <span className="hud-rank">{DAY_LABEL(events[hot].id)?.value}</span>
              <span className="intel-core-sm">{events[hot].prize.startsWith('₹') ? events[hot].prize : 'Certificate'}</span>
              <span className="hud-sub">{events[hot].prize.startsWith('₹') ? 'Prize' : 'Reward'}</span>
            </>
          ) : (
            <>
              <span className="hud-rank">{String(events.length).padStart(2, '0')} {events.length === 1 ? 'event' : 'events'}</span>
              <span className="intel-core">{cash ? inr(hero.prizePool!) : 'Certified'}</span>
              <span className="hud-sub">{cash ? 'Prize pool' : 'Hands-on'}</span>
            </>
          )}
        </div>
      </div>
      <div className="mt-1 text-center hud-sub text-slate-300">{when.value} · {when.sub}</div>

      {/* Events by day */}
      <div className="mt-4 space-y-3">
        {groups.map((g) => (
          <div key={g.key}>
            <div className="intel-day-h" style={{ ['--ac' as string]: INTEL_DAY_COL[Math.max(0, g.key)] }}>
              <i aria-hidden="true" />{groupLabel(g.key)}
            </div>
            <div className="mt-1.5 space-y-1.5">
              {g.items.map(({ ev, i }) => (
                <button
                  key={ev.id}
                  type="button"
                  onMouseEnter={() => setHot(i)}
                  onFocus={() => setHot(i)}
                  onBlur={() => setHot(null)}
                  onClick={() => onPick(i)}
                  className={`intel-plate group ${hot === i ? 'is-hot' : ''}`}
                  style={{ ['--ac' as string]: colOf(ev) }}
                >
                  <span className="intel-plate-name">{ev.title}</span>
                  <ChevronRight className="w-4 h-4 shrink-0 intel-plate-go" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Event fields the admin panel may override (see adminData.ts).
export const EDITABLE_EVENT_FIELDS = ['title', 'tag', 'team', 'prize', 'desc', 'rules', 'placeholder', 'coordinators', 'venue'] as const;

/* Coordinators: student coordinators per event (4 for the hackathon, 2 for the others) (stored with the event's edits), and the overall
   student (3) and faculty (2) coordinators for the whole fest, shown on the main page. Set from the admin
   panel, Events tab. */
export type Contact = { name: string; phone: string; role?: string };
export const COORDINATORS_KEY = 'site:coordinators';
/** Student coordinators an event has: 4 for the hackathon, 2 for every other event. */
export const eventCoordinatorLimit = (eventId: string) => (eventId === 'hackathon' ? 4 : 2);
export const OVERALL_STUDENTS = 3;
export const OVERALL_FACULTY = 2;
/** A phone number as typed: digits, spaces, dashes and a leading +, 7 to 15 digits. */
export const isPhone = (p: string) => /^\+?[0-9][0-9 -]*$/.test(p) && (p.match(/[0-9]/g) ?? []).length >= 7 && (p.match(/[0-9]/g) ?? []).length <= 15;
/** Contacts from storage: trimmed, empty rows dropped, at most `max`. */
export const cleanContacts = (raw: unknown, max: number): Contact[] =>
  (Array.isArray(raw) ? raw : [])
    .map((c) => {
      const role = typeof c?.role === 'string' ? c.role.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
      return {
        name: typeof c?.name === 'string' ? c.name.trim().replace(/\s+/g, ' ').slice(0, 60) : '',
        phone: typeof c?.phone === 'string' ? c.phone.trim().slice(0, 20) : '',
        ...(role ? { role } : {})   // only when set, so stored event coordinators keep their shape
      };
    })
    .filter((c) => c.name)
    .slice(0, max);
const OVERALL: { students: Contact[]; faculty: Contact[] } = { students: [], faculty: [] };
/** tel: link for a phone number as typed. */
const telHref = (p: string) => `tel:${p.replace(/[^0-9+]/g, '')}`;

// A list of coordinators with call links.
function ContactList({ people, accent }: { people: Contact[]; accent: string }) {
  return (
    <ul className="space-y-2">
      {people.map((c) => (
        <li key={c.name + c.phone} className="flex items-center justify-between gap-3">
          <span className="text-sm font-bold text-slate-100 truncate">{c.name}</span>
          {c.phone && (
            <a href={telHref(c.phone)} onClick={(e) => e.stopPropagation()} className={`shrink-0 inline-flex items-center gap-1.5 font-mono text-xs ${accent} hover:underline`}>
              <Phone className="w-3.5 h-3.5" /> {c.phone}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
/* Chief guests and sponsors, managed from the admin panel (Guests & sponsors tab). Stored as two rows of the
   same shared edits table as the event edits ('site:guests', 'site:sponsors'), each { items: [...] }. */
export const GUESTS_KEY = 'site:guests';
export const SPONSORS_KEY = 'site:sponsors';
export type Guest = { id: string; name: string; role: string; tag: string; photo: string; revealed: boolean };
export type Sponsor = { id: string; name: string; tier: string; logo: string; url: string; dark?: boolean };   // dark: a light logo shown on a navy plate
// Tiers in the order the site lists them; any other tier an admin types comes after these.
export const SPONSOR_TIERS = ['Title Sponsor', 'Presented By', 'Co-Presented By', 'Co-Sponsor', 'Associate Sponsor', 'Prize Sponsor', 'Technical Partner',
  'Knowledge Partner', 'Hospitality Partner', 'Media Partner', 'Merchandise Partner', 'Partner'];
export const GUEST_TAGS = ['Chief Guest', 'Guest of Honour', 'Special Guest', 'Keynote Speaker'];
// Until the organisers announce them: five encrypted slots, the chief guest and four more.
const GUESTS_DEFAULT: Guest[] = [
  { id: 'g1', name: '', role: '', tag: 'Chief Guest', photo: '', revealed: false },
  { id: 'g2', name: '', role: '', tag: 'Guest of Honour', photo: '', revealed: false },
  { id: 'g3', name: '', role: '', tag: 'Guest of Honour', photo: '', revealed: false },
  { id: 'g4', name: '', role: '', tag: 'Special Guest', photo: '', revealed: false },
  { id: 'g5', name: '', role: '', tag: 'Special Guest', photo: '', revealed: false }
];
let GUESTS: Guest[] = GUESTS_DEFAULT;
let SPONSORS: Sponsor[] = [];
/** Only pictures the site can show safely: an uploaded image (data URL) or an https link. */
export const safeImg = (u: unknown): string =>
  typeof u === 'string' && (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(u) || /^https:\/\/[^\s"'<>]+$/i.test(u)) ? u : '';
export const safeLink = (u: unknown): string => {
  if (typeof u !== 'string' || !u.trim()) return '';
  try { const x = new URL(/^https?:\/\//i.test(u.trim()) ? u.trim() : `https://${u.trim()}`); x.protocol = 'https:'; return x.toString(); } catch { return ''; }
};
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
export const readGuests = (data: Record<string, unknown> | undefined): Guest[] =>
  Array.isArray(data?.items) ? (data!.items as Record<string, unknown>[]).map((g, i) => ({
    id: str(g.id, 40) || `g${i}`, name: str(g.name, 80), role: str(g.role, 160), tag: str(g.tag, 40) || 'Guest',
    photo: safeImg(g.photo), revealed: g.revealed !== false
  })) : [];
export const readSponsors = (data: Record<string, unknown> | undefined): Sponsor[] =>
  Array.isArray(data?.items) ? (data!.items as Record<string, unknown>[]).map((x, i) => ({
    id: str(x.id, 40) || `s${i}`, name: str(x.name, 80), tier: str(x.tier, 40) || 'Partner', logo: safeImg(x.logo), url: safeLink(x.url)
  })).filter((x) => x.name || x.logo) : [];

/* Social links shown in the footer, set from the admin panel (Events tab). Empty until an admin adds them. */
export const SOCIAL_KEY = 'site:social';
export const SOCIAL_NETWORKS = [
  { id: 'linkedin', label: 'LinkedIn', icon: Linkedin, hosts: ['linkedin.com', 'lnkd.in'] },
  { id: 'instagram', label: 'Instagram', icon: Instagram, hosts: ['instagram.com', 'instagr.am'] },
  { id: 'youtube', label: 'YouTube', icon: Youtube, hosts: ['youtube.com', 'youtu.be'] }
] as const;
export type SocialId = (typeof SOCIAL_NETWORKS)[number]['id'];
const SOCIAL: Partial<Record<SocialId, string>> = {};
// Used until an admin sets a link: KPRIET's own pages.
const SOCIAL_DEFAULTS: Record<SocialId, string> = {
  youtube: 'https://www.youtube.com/@KPRIETonline',
  instagram: 'https://www.instagram.com/kprietonline/',
  linkedin: 'https://www.linkedin.com/school/kprietonline/posts/?feedView=all'
};
/** The link as a safe https URL on that network's own site, or '' if it is not one. */
export const cleanSocialUrl = (id: SocialId, raw: unknown): string => {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
    const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
    const net = SOCIAL_NETWORKS.find((n) => n.id === id)!;
    if (!net.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return '';
    u.protocol = 'https:';
    return u.toString();
  } catch { return ''; }
};

// Layers admin edits over the built-in data above, in place.
const applyOverrides = (overrides: Overrides) => {
  for (const [id, data] of Object.entries(overrides)) {
    if (id === SOCIAL_KEY) {
      for (const n of SOCIAL_NETWORKS) SOCIAL[n.id] = cleanSocialUrl(n.id, data[n.id]);
      continue;
    }
    if (id === COORDINATORS_KEY) {
      OVERALL.students = cleanContacts(data.students, OVERALL_STUDENTS);
      OVERALL.faculty = cleanContacts(data.faculty, OVERALL_FACULTY);
      continue;
    }
    if (id === GUESTS_KEY) { const g = readGuests(data); GUESTS = g.length ? g : GUESTS_DEFAULT; continue; }
    if (id === SPONSORS_KEY) { SPONSORS = readSponsors(data); continue; }
    if (id.startsWith('hero:')) {
      const h = heroByKey(id.slice(5));
      if (h && typeof data.prizePool === 'number') h.prizePool = data.prizePool;
      continue;
    }
    const ev = HEROES.flatMap((h) => h.events).find((e) => e.id === id);
    if (!ev) continue;
    for (const f of EDITABLE_EVENT_FIELDS) if (f in data) (ev as Record<string, unknown>)[f] = data[f];
    if ('coordinators' in data) ev.coordinators = cleanContacts(data.coordinators, eventCoordinatorLimit(ev.id));
  }
};

/* ============================ FEST PASSES ========================= */
export type PassId = 'hackathon' | 'oneday' | 'twoday' | 'exclusive';
type FestPass = {
  id: PassId; name: string; price: number; theme: ThemeKey; badge?: string;
  blurb: string; perks: string[]; valid: string;
  team?: { min: number; max: number };  // priced per member; one registration covers the whole team
  pickDay?: boolean;                    // valid on a single day the holder chooses
  hackathon: boolean;                   // includes the Bumblebee Hackathon
};
export const FEST_DAYS = ['FEB 5', 'FEB 6'];
export const PASSES: FestPass[] = [   // listed by price: ₹499 · ₹499 · ₹399 · ₹299
  {
    id: 'hackathon', name: 'HACKATHON PASS', price: 499, theme: 'amber', badge: 'FLAGSHIP',
    blurb: 'Entry to the 24-hour Bumblebee Hackathon for your whole team.',
    perks: ['24-hour hackathon · teams of 3 – 4 (mentor optional)', 'Lunch, dinner & breakfast: ₹100 food token', 'Refreshments day & night · Wi-Fi', '₹499 for each team member'],
    valid: 'FEB 5 – 6 · 24 HOURS', team: { min: 3, max: 4 }, hackathon: true
  },
  {
    id: 'exclusive', name: 'EXCLUSIVE PASS', price: 499, theme: 'rose', badge: 'ALL ACCESS',
    blurb: 'Every event at OPTIMUS \'27 except the hackathon.',
    perks: ['All presentations', 'All workshops', 'All non-technical events', 'Valid on Feb 5 & Feb 6'],
    valid: 'FEB 5 & FEB 6', hackathon: false
  },
  {
    id: 'twoday', name: 'TWO-DAY PASS', price: 399, theme: 'purple',
    blurb: 'Both days of the fest, double the events.',
    perks: ['2 of the 4 presentations', '2 workshops', '2 non-technical events', 'Valid on Feb 5 & Feb 6'],
    valid: 'FEB 5 & FEB 6', hackathon: false
  },
  {
    id: 'oneday', name: 'ONE-DAY PASS', price: 299, theme: 'cyan',
    blurb: 'A day of technical and fun events on Feb 5 or Feb 6.',
    perks: ['1 of the 2 presentations that day', '1 workshop', '1 non-technical event', 'Valid on one day: Feb 5 or Feb 6'],
    valid: '', pickDay: true, hackathon: false
  }
];
const passById = (id: PassId) => PASSES.find((p) => p.id === id)!;
// Passes that grant entry to an event: the hackathon needs a hackathon pass, everything else any other pass.
const passesFor = (ev: EventItem) => PASSES.filter((p) => (ev.id === 'hackathon' ? p.hackathon : p.id !== 'hackathon'));
export const inr = (n: number) => '₹' + n.toLocaleString('en-IN');

/* ====================== EVENT BOOKING (ONE / TWO-DAY) ===================== */
const eventTitle = (id: string) => HEROES.flatMap((h) => h.events).find((e) => e.id === id)?.title ?? id;
const PICK_KINDS = ['presentation', 'workshop', 'nontech'] as const;
const KIND_PLURAL: Record<(typeof PICK_KINDS)[number], string> = { presentation: 'PRESENTATIONS', workshop: 'WORKSHOPS', nontech: 'NON-TECHNICAL' };

// What the pass allows: the One-Day and Two-Day passes need their events booked up front; the
// Exclusive pass simply includes every event except the hackathon.
function EventPicker({ pass, day, selected, onChange, ring, text }: {
  pass: 'oneday' | 'twoday'; day: number; selected: string[]; onChange: (ids: string[]) => void; ring: string; text: string;
}) {
  const quota = PASS_QUOTA[pass];
  const count = (k: EventKind) => selected.filter((id) => EVENT_SCHEDULE[id]?.kind === k).length;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="space-y-4 lg:space-y-2.5">
      <p className="text-[11px] text-slate-400">
        Book your events now: you can only attend the events you pick, and your QR shows them at the door.
        {pass === 'oneday' ? ` Only events on ${FEST_DAYS[day]} are listed.` : ` One of each kind per day: one presentation and one non-technical event on ${FEST_DAYS[0]}, and one of each on ${FEST_DAYS[1]}.`}
      </p>
      {PICK_KINDS.map((kind) => {
        const full = count(kind) >= quota[kind];
        const options = Object.entries(EVENT_SCHEDULE).filter(([, s]) => s.kind === kind && (pass === 'twoday' || s.day === day));
        return (
          <div key={kind}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-mono text-slate-400">{KIND_PLURAL[kind]}</span>
              <span className={`text-[10px] font-mono font-bold tracking-widest ${full ? text : 'text-slate-500'}`}>{count(kind)} / {quota[kind]} PICKED</span>
            </div>
            <div className="grid gap-1.5 lg:grid-cols-2">
              {options.map(([id, s]) => {
                const on = selected.includes(id);
                // two-day pass: one of each kind per day, so another event of this kind on the same day locks it
                const dayTaken = pass === 'twoday' && selected.some((x) => x !== id && EVENT_SCHEDULE[x]?.kind === kind && EVENT_SCHEDULE[x]?.day === s.day);
                const locked = !on && (full || dayTaken);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    disabled={locked}
                    onClick={() => toggle(id)}
                    className={`w-full flex items-center justify-between gap-3 text-left px-3 py-2.5 lg:py-2 rounded-xl border transition-colors ${on ? `${ring} bg-slate-950` : 'border-slate-800 bg-slate-950/80 hover:border-slate-600'} ${locked ? 'opacity-40 cursor-not-allowed' : ''}`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className={`shrink-0 w-4 h-4 rounded border flex items-center justify-center ${on ? `${ring} ${text}` : 'border-slate-600'}`}>
                        {on && <CheckCircle className="w-3.5 h-3.5" />}
                      </span>
                      <span className="text-xs font-bold tracking-wide text-slate-100 truncate">{eventTitle(id)}</span>
                    </span>
                    <span className="shrink-0 text-[10px] font-mono tracking-widest text-slate-400">{FEST_DAYS[s.day]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ==================== THREE.JS HERO BACKGROUND ==================== */
// Cinematic procedural stage. Mechs are built from faceted, extruded armour
// plates over an exposed mechanical frame, finished with weathered PBR paint
// (grime/scratch roughness, panel-seam bump, dirt), and stand on a wet
// reflective floor in front of a hazy city skyline, sweeping searchlights, a
// backlit energy gate and drifting embers.
const GROUND_Y = -3.0;

const canvasTexture = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = false) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
};

// Roughness: mid grey with glossy/rough blotches, fine noise and bright scratches.
const makeGrimeTexture = () => canvasTexture(512, 512, (g) => {
  g.fillStyle = '#8c8c8c';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 110; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 12 + Math.random() * 70;
    const v = Math.random() < 0.5 ? 70 : 205;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${v},${v},${v},0.32)`);
    grad.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const img = g.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 34;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 220; i++) {
    g.strokeStyle = `rgba(235,235,235,${0.25 + Math.random() * 0.4})`;
    g.lineWidth = 0.4 + Math.random() * 1.1;
    const x = Math.random() * 512, y = Math.random() * 512, a = Math.random() * Math.PI, l = 5 + Math.random() * 45;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
});

// Bump: recessed panel seams with a raised lip, rivets and vent slots.
const makePanelTexture = () => canvasTexture(512, 512, (g) => {
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 512, 512);
  const split = (x: number, y: number, w: number, h: number, d: number) => {
    if (d > 3 || w < 70 || h < 70 || Math.random() < 0.18 * d) {
      g.strokeStyle = '#262626';
      g.lineWidth = 3;
      g.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
      g.strokeStyle = '#b4b4b4';
      g.lineWidth = 1;
      g.strokeRect(x + 4, y + 4, w - 8, h - 8);
      g.fillStyle = '#d2d2d2';
      [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]].forEach(([rx, ry]) => {
        g.beginPath();
        g.arc(rx, ry, 2.2, 0, Math.PI * 2);
        g.fill();
      });
      if (Math.random() < 0.25) {
        g.fillStyle = '#303030';
        for (let k = 0; k < 5; k++) g.fillRect(x + w * 0.2, y + h * 0.3 + k * 8, w * 0.6, 3);
      }
      return;
    }
    if (w > h) {
      const s = w * (0.3 + Math.random() * 0.4);
      split(x, y, s, h, d + 1);
      split(x + s, y, w - s, h, d + 1);
    } else {
      const s = h * (0.3 + Math.random() * 0.4);
      split(x, y, w, s, d + 1);
      split(x, y + s, w, h - s, d + 1);
    }
  };
  split(0, 0, 512, 512, 0);
});

// Colour multiplier: soot blotches and vertical grime streaks.
const makeDirtTexture = () => canvasTexture(512, 512, (g) => {
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = 20 + Math.random() * 80;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(70,60,50,0.1)');
    grad.addColorStop(1, 'rgba(70,60,50,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, l = 30 + Math.random() * 120;
    const grad = g.createLinearGradient(x, y, x, y + l);
    grad.addColorStop(0, 'rgba(40,35,30,0.12)');
    grad.addColorStop(1, 'rgba(40,35,30,0)');
    g.fillStyle = grad;
    g.fillRect(x, y, 1 + Math.random() * 3, l);
  }
}, true);

const makeGlowTexture = () => canvasTexture(256, 256, (g) => {
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
}, true);

const makeWindowTexture = () => canvasTexture(128, 256, (g) => {
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 256);
  for (let y = 6; y < 250; y += 9) {
    for (let x = 5; x < 122; x += 8) {
      if (Math.random() < 0.28) {
        g.fillStyle = Math.random() < 0.6
          ? `rgba(255,${(170 + Math.random() * 60) | 0},90,${0.5 + Math.random() * 0.5})`
          : `rgba(120,200,255,${0.4 + Math.random() * 0.5})`;
        g.fillRect(x, y, 4, 5);
      }
    }
  }
}, true);

const makeGridTexture = () => canvasTexture(256, 256, (g) => {
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255,255,255,0.22)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(128, 0);
  g.lineTo(128, 256);
  g.moveTo(0, 128);
  g.lineTo(256, 128);
  g.stroke();
}, true);

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform float uTime;
uniform float uStars;
varying vec3 vDir;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uMid, smoothstep(-0.02, 0.22, h));
  col = mix(col, uTop, smoothstep(0.22, 0.85, h));
  float g = pow(max(dot(normalize(vec3(d.x, d.y * 3.0, d.z)), vec3(0.0, 0.0, -1.0)), 0.0), 5.0);
  col += uGlow * g * 1.3;
  col = mix(col, uHorizon * 0.25, 1.0 - smoothstep(-0.35, 0.0, h));
  if (uStars > 0.5 && h > 0.12) {
    float s = hash(floor(d * 380.0));
    float tw = 0.55 + 0.45 * sin(uTime * 1.7 + s * 60.0);
    col += vec3(0.85, 0.9, 1.0) * step(0.9972, s) * tw * smoothstep(0.12, 0.45, h);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const BEAM_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  float edge = pow(abs(dot(vN, vV)), 2.0);
  // Clamp: interpolated vUv.y can overshoot 1.0 at the cone rim, and pow() of a
  // negative base is NaN (rendered as black arcs on screen).
  float fade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.4) * smoothstep(0.0, 0.04, vUv.y);
  gl_FragColor = vec4(uColor * uIntensity * edge * fade, 1.0);
}`;

const makeSkyMaterial = (glow: THREE.Color, stars: boolean) =>
  new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: new THREE.Color(0x020409) },
      uMid: { value: new THREE.Color(0x07101f) },
      uHorizon: { value: new THREE.Color(0x142a44) },
      uGlow: { value: glow },
      uTime: { value: 0 },
      uStars: { value: stars ? 1 : 0 }
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false
  });

// Soft, seamlessly tiling cloud noise (alpha) for ground mist and sky cloud banks.
const makeCloudTexture = () => canvasTexture(256, 256, (g) => {
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 18 + Math.random() * 60;
    const a = 0.05 + Math.random() * 0.12;
    for (const ox of [-256, 0, 256]) {
      for (const oy of [-256, 0, 256]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grad.addColorStop(0, `rgba(255,255,255,${a})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
});

// Concentric bands for the planet ring (RingGeometry UVs are planar, so draw circles).
const makeRingTexture = () => canvasTexture(512, 512, (g) => {
  g.clearRect(0, 0, 512, 512);
  for (let r = 166; r < 255; r++) {
    const edge = (r > 230 ? (255 - r) / 25 : 1) * (r < 180 ? (r - 166) / 14 : 1);
    const a = (0.15 + 0.6 * Math.abs(Math.sin(r * 0.21) * Math.sin(r * 0.057))) * edge;
    g.strokeStyle = `rgba(255,255,255,${a})`;
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(256, 256, r, 0, Math.PI * 2);
    g.stroke();
  }
}, true);

// Neon billboard face: glowing frame, big title, small caption.
const makeBillboardTexture = (title: string, sub: string, color: string) => canvasTexture(512, 256, (g) => {
  g.fillStyle = '#05070c';
  g.fillRect(0, 0, 512, 256);
  g.strokeStyle = color;
  g.lineWidth = 6;
  g.shadowColor = color;
  g.shadowBlur = 18;
  g.strokeRect(14, 14, 484, 228);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 86;
  g.font = '900 ' + size + 'px "Arial Black", Impact, sans-serif';
  while (g.measureText(title).width > 450 && size > 30) {
    size -= 4;
    g.font = '900 ' + size + 'px "Arial Black", Impact, sans-serif';
  }
  g.fillStyle = color;
  g.fillText(title, 256, 112);
  g.shadowBlur = 8;
  g.fillStyle = '#e8f1ff';
  g.font = '700 28px "Courier New", monospace';
  g.fillText(sub, 256, 196);
}, true);

const PLANET_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
void main() {
  vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const PLANET_FRAG = /* glsl */ `
uniform vec3 uRim;
uniform vec3 uLight;
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
void main() {
  float fres = pow(clamp(1.0 - dot(vN, vV), 0.0, 1.0), 3.0);
  float lit = max(dot(vN, normalize(uLight)), 0.0);
  vec3 p = normalize(vP);
  float bands = 0.5 + 0.5 * sin(p.y * 22.0 + sin(p.x * 9.0) * 1.6);
  float grid = max(step(0.965, fract(p.x * 18.0 + 0.5)), step(0.965, fract(p.y * 18.0 + 0.5)));
  vec3 surf = mix(vec3(0.025, 0.03, 0.045), vec3(0.09, 0.1, 0.13), bands) * (0.15 + lit * 1.3);
  vec3 cityGlow = vec3(1.0, 0.55, 0.25) * grid * 0.35 * (1.0 - smoothstep(0.0, 0.35, lit));
  gl_FragColor = vec4(surf + cityGlow + uRim * fres * 1.8, 1.0);
}`;

// Rough GPU class so phones and integrated-graphics laptops get a lighter scene.
//   low  – phones/tablets, software renderers, Intel integrated GPUs, ≤4 cores or ≤4 GB RAM
//   mid  – AMD integrated GPUs and small screens
//   high – discrete GPUs and Apple silicon
type QualityTier = 'low' | 'mid' | 'high';
let cachedTier: QualityTier | null = null;
const detectQualityTier = (width: number = window.innerWidth): QualityTier =>
  (cachedTier ??= probeQualityTier(width));
const probeQualityTier = (width: number): QualityTier => {
  const q = new URLSearchParams(window.location.search).get('quality');
  if (q === 'low' || q === 'mid' || q === 'high') return q;
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (navigator.maxTouchPoints > 1 && window.matchMedia('(pointer: coarse)').matches);
  const cores = navigator.hardwareConcurrency || 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl && ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* no WebGL info — fall back to the other hints */ }
  if (mobile || cores <= 4 || mem <= 4) return 'low';
  // Every Intel integrated GPU (HD, UHD, Iris, Xe) goes to lite: measured ~24 fps with bloom vs a steady cap without.
  if (/SwiftShader|llvmpipe|Software|Basic Render|Mali|Adreno|PowerVR|Intel(?!.*Arc)/i.test(gpu)) return 'low';
  // Privacy browsers (Brave, Firefox resist-fingerprinting) hide or fake the GPU name. Without a
  // name we can trust, a machine with 8 or fewer cores is most likely a laptop on integrated
  // graphics, so it starts light instead of stuttering until the render loop sheds effects.
  const discrete = /NVIDIA|GeForce|Quadro|RTX|GTX|Radeon (RX|Pro)|Arc/i.test(gpu);
  const hiddenGpu = !discrete && (!gpu || /Generic|ANGLE \(Google/i.test(gpu) || !!(navigator as Navigator & { brave?: unknown }).brave);
  if (hiddenGpu && cores <= 8) return 'low';
  if (!gpu || width < 1024 || /Radeon(\(TM\))? Graphics|Vega|Generic|ANGLE \(Google/i.test(gpu)) return 'mid';
  return 'high';
};

// Lets the stylesheet drop paint-heavy decoration (filters, blurs, particles) on weaker devices.
if (typeof document !== 'undefined') document.documentElement.classList.add(`tier-${detectQualityTier()}`);

// Scroll-driven "events stage": the events section writes which leader is on stage and where
// (u: −1 = left screen edge, +1 = right edge, beyond ±1 = off screen). Mutated in place on scroll,
// read every frame, so scrolling never re-renders React.
// Set while opaque page content hides the whole 3D scene (the techno-fest + prize sections filling
// the screen, or the certificate page's backdrop). The render loop idles then, which frees the
// GPU / CPU for scrolling on phones and integrated-graphics laptops.
export const sceneGate = { scroll: false, page: false, glide: false, gliding: false };   // gliding: any header jump in progress
// The arena's announcement board reads the admin panel's announcements from here (newest first); the page sets
// them and calls redraw, which the scene provides while it is mounted.
export const boardFeed: { items: { message: string; date: string }[]; redraw: (() => void) | null } = { items: [], redraw: null };
// While the first-time EXPLORE transition runs it drives the techno-fest vars itself (time-based),
// so the section's own scroll handler stands aside.
const tfDrive = { on: false };

/* User-scroll lock for the scripted switches (EXPLORE, the way back). A touchpad swipe is one gesture to the
   browser: when its first event is not cancelled (the home page has nothing to scroll, so nothing cancels it), the
   rest of the swipe, momentum included, can no longer be cancelled at all and keeps scrolling the page natively,
   fighting the switch's own glide on every frame. That was the touchpad-only lag. overflow: hidden on the root stops
   every kind of user scrolling (touchpad, wheel, touch, keys) while still letting the glide move the page with
   scrollTo. Set inline on <html> only: cheap, and separate from the popups' lock on <body>. */
const scrollLock = new Set<string>();
// Phones and tablets: touch screens up to 1024 px, or any screen under 768 px.
const touchSmall = () => window.matchMedia('(max-width: 767px), (pointer: coarse) and (max-width: 1024px)').matches;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// EXPLORE (home -> techno-fest) glides everywhere (phones: a lighter, shorter glide) unless the visitor prefers less
// motion. The way back glides on laptops only: on phones it jumps, because the reverse glide made scrolling back up stick.
const exploreGlides = () => !reducedMotion();
const backGlides = () => !reducedMotion() && !touchSmall();
// High-pixel screens (a 1440p / 4K monitor, or 125–150 % scaling on one: over ~3.5 million physical pixels) glide
// between the home page and the techno-fest page in a lighter mode: the full-screen layers the browser blends on
// every frame of the 1 s switch cost in proportion to the pixels, which is what made big monitors stutter while
// laptops stayed smooth. The full look comes back the moment the switch lands.
const bigScreen = () => window.innerWidth * window.innerHeight * (window.devicePixelRatio || 1) ** 2 > 3.5e6;
const lockUserScroll = (why: string, on: boolean) => {
  if (on) scrollLock.add(why); else scrollLock.delete(why);
  document.documentElement.style.overflow = scrollLock.size ? 'hidden' : '';
  if (why === 'switch') document.documentElement.classList.toggle('glide-lite', on && (bigScreen() || touchSmall()));   // phones glide light too
};

/* A hard flick of the wheel or touchpad keeps sending scroll events for a moment after it ends (momentum). When a
   switch lands mid-flick, those leftovers would scroll the new page on past where it should stop. This keeps the
   page locked until the input has been quiet for a short moment (at most 1.5 s), then normal scrolling resumes.
   lastInput: when the last wheel / touch event of the flick arrived. */
const holdScrollMomentum = (lastInput: number) => {
  const QUIET = 220, MAX = 1500;
  const t0 = performance.now();
  let last = lastInput;
  if (t0 - last > QUIET) return;   // no flick going on (e.g. the switch came from a click)
  const note = (e: Event) => {
    last = performance.now();
    if (e.cancelable) e.preventDefault();
    e.stopImmediatePropagation();   // the site's own smooth-wheel and page handlers must not see it either
  };
  const opts = { capture: true, passive: false } as const;
  window.addEventListener('wheel', note, opts);
  window.addEventListener('touchmove', note, opts);
  lockUserScroll('momentum', true);
  const timer = window.setInterval(() => {
    const now = performance.now();
    if (now - last > QUIET || now - t0 > MAX) {
      clearInterval(timer);
      window.removeEventListener('wheel', note, opts);
      window.removeEventListener('touchmove', note, opts);
      lockUserScroll('momentum', false);
    }
  }, 50);
};

/* Touchpad or mouse wheel? Touchpads send a stream of small, often fractional steps (and their momentum keeps the
   stream going); a mouse wheel sends whole notches (multiples of 120 in wheelDelta, about 100 px or more each).
   Touchpad scrolling is already smooth, so the site leaves it to the browser's own fast scrolling. */
let touchpadUntil = 0;
const isTouchpad = (e: WheelEvent) => {
  const now = performance.now();
  if (e.deltaMode !== 0) return false;   // lines / pages: a classic mouse wheel
  const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  const notch = wd ? Math.abs(wd) >= 120 && wd % 120 === 0 : Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY);
  if (!notch || e.deltaX !== 0) touchpadUntil = now + 350;   // the rest of this swipe (and its momentum) is the touchpad too
  return now < touchpadUntil;
};

/* Smooth wheel scrolling (mouse wheels on desktop; touchpads and phones already glide natively). Each wheel step moves
   a target; the page eases towards it every frame. It steps aside whenever something else scrolls the page (a
   header jump, the keyboard, a page switch), inside popups and other inner scroll areas, while a scroll lock or a
   page transition is on, and for visitors who prefer less motion. */
const installSmoothWheel = () => {
  if (!window.matchMedia('(pointer: fine)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const root = document.documentElement;
  let target = 0, current = 0, raf = 0, lastT = 0, lastSet = -1;
  const stop = () => { cancelAnimationFrame(raf); raf = 0; lastSet = -1; };
  const step = (t: number) => {
    // someone else moved the page since our last frame: let them have it
    if (lastSet >= 0 && Math.abs(window.scrollY - lastSet) > 3) { stop(); return; }
    const dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;
    current += (target - current) * (1 - Math.exp(-dt * 13));
    if (Math.abs(target - current) < 0.6) current = target;
    window.scrollTo({ top: current, behavior: 'instant' as ScrollBehavior });
    lastSet = window.scrollY;
    if (current !== target) raf = requestAnimationFrame(step); else { raf = 0; lastSet = -1; }
  };
  const innerScroller = (el: Element | null, dy: number) => {
    for (let n = el instanceof Element ? el : null; n && n !== document.body && n !== root; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) {
        if ((dy < 0 && n.scrollTop > 0) || (dy > 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1)) return true;
      }
    }
    return false;
  };
  const onWheel = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || tfDrive.on) return;
    if (isTouchpad(e)) { if (raf) stop(); return; }   // touchpad: the browser's own (threaded) scrolling, untouched
    if (document.body.style.overflow === 'hidden' || root.style.overflow === 'hidden') return;
    const max = root.scrollHeight - window.innerHeight;
    if (max <= 2) return;   // nothing to scroll (the home screen: its own wheel handling opens the site)
    if (innerScroller(e.target as Element, e.deltaY)) return;
    const d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
    if (!raf) { target = current = window.scrollY; }
    const next = Math.min(max, Math.max(0, target + d));
    if (next === target && (target === 0 || target === max)) return;   // at an end: let the page react (e.g. back to home)
    target = next;
    e.preventDefault();
    if (!raf) { lastT = performance.now(); lastSet = -1; raf = requestAnimationFrame(step); }
  };
  window.addEventListener('wheel', onWheel, { passive: false });
  return () => { stop(); window.removeEventListener('wheel', onWheel); };
};
// The second page (techno fest → footer) while the hero page is up: kept laid out but hidden (content-visibility),
// so EXPLORE only reveals it. Nothing may measure it while hidden, or the browser lays it all out again.
// restHidden: everything below the techno-fest headline, which also stays hidden while EXPLORE or the way back
// glides (only the headline is on screen then). Scroll handlers that measure sections down there check it: a
// measurement inside the hidden part makes the browser lay all of it out again, on every frame of the glide.
const page2 = { hidden: true, restHidden: true };
// The hero fade (--hero-out) and the arena dimmer (--scene-dim) are set on the one element that uses each,
// not on the page root: a custom property on the root makes the browser restyle the entire page on every
// frame of the EXPLORE / back transitions, which is what made them stutter.
const pageVar = (name: '--hero-out' | '--scene-dim', v: string) => {
  document.querySelectorAll<HTMLElement>(name === '--hero-out' ? '.hero-band' : '.scene-dim').forEach((el) => el.style.setProperty(name, v));
};

export type StageState = {
  key: string | null;
  u: number;
  introId: number;     // bumps when a leader appears for the first time: play its drive-in + transform
  introKey: string;
  fromU: number;       // where that first entrance starts (off screen, on the card's side)
  standU: number;      // where it stops and transforms
  enterU: number;      // off-screen edge the current leader joins from (depends on scroll direction)
  leaveKey: string;    // leader that just lost the stage: it keeps walking until it is off screen
  leaveU: number;      // the off-screen edge it walks to
  settled: boolean;    // set by the 3D scene: the leader on stage has finished its intro and reached its mark
  snapHide: boolean;   // hide off-stage robots at once (after a header jump) instead of fading / walking them off
  // Allspark roster: every leader whose board is on screen stands beside it. u = across the floor (−1 … 1 of the
  // half-width), dy = how far the board sits from its resting place, in half-screens (negative = scrolled up).
  rows: Record<string, { u: number; dy: number }>;
};

const ThreeHeroBackground = ({
  activeHero,
  onSelectHero,
  intro,
  paused = false,
  onReady,
  stage
}: {
  activeHero: string | null;
  onSelectHero: (key: string) => void;
  intro: { key: string; id: number } | null;
  paused?: boolean;    // true while something opaque covers the scene
  onReady?: () => void;   // fired once the scene is built and its first frames are drawn
  stage?: React.MutableRefObject<StageState>;
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);
  const focusRef = useRef<string | null>(activeHero);
  const selectRef = useRef(onSelectHero);

  useEffect(() => { focusRef.current = activeHero; }, [activeHero]);
  useEffect(() => { selectRef.current = onSelectHero; }, [onSelectHero]);
  const introRef = useRef(intro);
  useEffect(() => { introRef.current = intro; }, [intro]);
  const pausedRef = useRef(paused);
  useEffect(() => { pausedRef.current = paused; }, [paused]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Size is zero-safe: the pane can be hidden (0x0) when the scene inits,
    // which would make the post-processing framebuffers incomplete.
    const getSize = () => ({
      w: mount.clientWidth || window.innerWidth || 1,
      h: mount.clientHeight || window.innerHeight || 1
    });
    const size0 = getSize();
    const tier = detectQualityTier(size0.w);
    const lowPower = tier !== 'high';
    // Lite: no post-processing, shadows or HDR download; renders straight to the canvas.
    const lite = tier === 'low';
    const isPhone = size0.w < 768;
    // The wet mirror floor re-renders the whole scene, so only the high tier gets it.
    const useMirror = !lowPower;
    const reflectScale = isPhone ? 0.35 : 0.5;

    /* ---------- renderer / camera ---------- */
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x0b1628, 0.0105);   // lighter haze: the leaders in the distance stay crisp

    const camera = new THREE.PerspectiveCamera(48, size0.w / size0.h, 0.5, 400);
    camera.position.set(0, 2.2, 18);

    // Everything is drawn through the composer's multisampled target, so the canvas
    // itself needs no MSAA. Render scale adapts to the frame rate (see animate()).
    // In lite mode there is no composer, so the canvas does its own (cheap) MSAA.
    const renderer = new THREE.WebGLRenderer({ antialias: lite, powerPreference: 'high-performance' });
    // Sharper leaders: start at a higher render scale where the device can take it. The adaptive step in
    // animate() still lowers it (and then the effects) on any device that runs slow, so this cannot cause lag
    // for long. Lite (weak) devices stay at 1.
    const strongDevice = (navigator.hardwareConcurrency || 4) >= 6;
    const DPR_CAP = Math.min(
      window.devicePixelRatio,
      lite ? 1 : isPhone ? (strongDevice ? 1.5 : 1.25) : tier === 'high' ? 1.5 : 1.25
    );
    // Pixel budget: how many pixels the GPU draws per frame, whatever the screen's density or size. A high-res
    // laptop (2560×1600 and up) or a big monitor would otherwise push 4–9 million pixels through MSAA and bloom
    // every frame, which is what made those screens stutter. Smoothness wins over the last bit of sharpness.
    // Lite (weak) devices draw about a million pixels: the arena still reads fine behind the page, and the GPU
    // keeps time for scrolling and the page's own animations.
    const PIX_BUDGET = lite ? 1.1e6 : isPhone ? 1.6e6 : tier === 'high' ? 2.6e6 : 2.0e6;
    const budgetDpr = (s: { w: number; h: number }) => Math.sqrt(PIX_BUDGET / Math.max(1, s.w * s.h));
    // Never render below the screen's real pixels (0.85 on the weakest devices) unless the budget needs it: a lower
    // scale is what made the leaders look blurry. A slow device sheds effects (bloom, mirror floor, shadows) first.
    let DPR_MAX = Math.min(DPR_CAP, budgetDpr(size0));
    let DPR_MIN = Math.min(DPR_MAX, lite ? 0.75 : 1);
    let dpr = DPR_MAX;
    renderer.setSize(size0.w, size0.h);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // Brighter than the original night-time look without washing out (the low tier, with fewer lights,
    // gets a little more).
    renderer.toneMappingExposure = lite ? 0.86 : 0.74;
    renderer.shadowMap.enabled = !lite;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The mirror floor re-renders the scene; without this the shadow map is redrawn
    // for that pass too. animate() flags one shadow update per frame instead.
    renderer.shadowMap.autoUpdate = false;
    mount.appendChild(renderer.domElement);

    /* ---------- shared procedural textures ---------- */
    const grimeTex = makeGrimeTexture();
    const panelTex = makePanelTexture();
    const dirtTex = makeDirtTexture();
    const glowTex = makeGlowTexture();
    const windowTex = makeWindowTexture();
    const gridTex = makeGridTexture();
    gridTex.repeat.set(66, 66);
    panelTex.repeat.set(0.45, 0.45);
    dirtTex.repeat.set(0.6, 0.6);
    const floorRough = grimeTex.clone();
    floorRough.repeat.set(12, 12);
    floorRough.needsUpdate = true;
    const textures = [grimeTex, panelTex, dirtTex, glowTex, windowTex, gridTex, floorRough];

    /* ---------- environment reflections matched to the backdrop ---------- */
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), makeSkyMaterial(new THREE.Color(0xff8a3d), false)));
    const softbox = (color: number, k: number, w: number, h: number, pos: [number, number, number]) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide })
      );
      m.position.set(...pos);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    };
    softbox(0xffffff, 5, 12, 4, [0, 15, 6]);      // overhead key
    softbox(0x9fd4ff, 3, 4, 12, [-15, 3, 3]);     // cool side strip
    softbox(0xffb070, 3, 4, 12, [15, 3, -4]);     // warm side strip
    softbox(0xffd6b0, 1.6, 14, 3, [0, 1.5, -17]); // horizon strip behind
    let envRT = pmrem.fromScene(envScene, 0.02);
    scene.environment = envRT.texture;
    envScene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (m.material as THREE.Material).dispose();
    });
    // Real photographed night-city lighting (Poly Haven "Shanghai Bund", CC0); the studio
    // environment above stays as the fallback until it loads.
    // The HDR is a 6 MB download plus a costly PMREM bake — lite devices keep the studio env.
    let envDisposed = false;
    if (!lite) new RGBELoader().load(BASE + 'env/shanghai_bund_2k.hdr', (hdr) => {
      if (envDisposed) {
        hdr.dispose();
        return;
      }
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const rt = pmrem.fromEquirectangular(hdr);
      hdr.dispose();
      envRT.dispose();
      envRT = rt;
      scene.environment = rt.texture;
      scene.environmentIntensity = 0.28;
      // Vehicles keep livelier reflections than the robots so paint, glass and rims read as real.
      Object.values(records).forEach((r) => r.vehMats.forEach((m) => {
        m.envMap = rt.texture;
        m.envMapIntensity = m.userData.vehEnv ?? 0.8;
        m.needsUpdate = true;
      }));
    });

    /* ---------- sky dome ---------- */
    const DEFAULT_ACCENT = 0xffa040;
    const accentNow = new THREE.Color(DEFAULT_ACCENT);
    const accentTarget = new THREE.Color(DEFAULT_ACCENT);
    const skyMat = makeSkyMaterial(new THREE.Color(DEFAULT_ACCENT).multiplyScalar(0.28), true);
    const sky = new THREE.Mesh(new THREE.SphereGeometry(160, 48, 24), skyMat);
    sky.renderOrder = -1;
    scene.add(sky);

    /* ---------- lighting ---------- */
    // Low tier: the two off-stage spotlights are left out (spot / point lights are the costliest per
    // pixel); a brighter sky light makes up for them.
    scene.add(new THREE.HemisphereLight(0x8a9fc8, 0x161a24, lite ? 0.8 : 0.5));
    const key = new THREE.DirectionalLight(0xfff0dc, 1.7);
    key.position.set(8, 18, 12);
    key.castShadow = true;
    key.shadow.mapSize.set(lowPower ? 1024 : 2048, lowPower ? 1024 : 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 70;
    key.shadow.camera.left = -16;
    key.shadow.camera.right = 16;
    key.shadow.camera.top = 16;
    key.shadow.camera.bottom = -16;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.025;
    scene.add(key);
    const rimWarm = new THREE.DirectionalLight(0xff9a3c, 1.1);
    rimWarm.position.set(-10, 6, -14);
    scene.add(rimWarm);
    const rimCool = new THREE.DirectionalLight(0x57b8ff, 1.0);
    rimCool.position.set(10, 5, -14);
    scene.add(rimCool);
    // Front fill lights the leaders' faces and chests toward the camera (directional: cheap, so every tier gets it).
    const frontFill = new THREE.DirectionalLight(0xc7d4f0, lite ? 0.6 : 0.48);
    frontFill.position.set(0, 4, 16);
    scene.add(frontFill);
    const gateLight = new THREE.PointLight(DEFAULT_ACCENT, 28, 30, 2);
    gateLight.position.set(0, GROUND_Y + 4.5, -8);
    scene.add(gateLight);

    /* ---------- wet reflective floor ---------- */
    let reflector: Reflector | null = null;
    if (useMirror) {
      reflector = new Reflector(new THREE.PlaneGeometry(220, 220), {
        clipBias: 0.003,
        textureWidth: Math.floor(size0.w * reflectScale),
        textureHeight: Math.floor(size0.h * reflectScale),
        color: 0x1e2126
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.y = GROUND_Y - 0.01;
      scene.add(reflector);
    }
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(220, 220),
      new THREE.MeshStandardMaterial({
        color: 0x06080d, metalness: 0.4, roughness: 0.9, roughnessMap: floorRough,
        emissive: 0x1c6a94, emissiveMap: gridTex, emissiveIntensity: 0.5,
        transparent: !!reflector, opacity: reflector ? 0.95 : 1,
        // Always win the depth test against the mirror just beneath it (no shimmer).
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      })
    );
    floor.renderOrder = 1;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = GROUND_Y;
    floor.receiveShadow = true;
    scene.add(floor);

    /* ---------- city skyline (instanced) ---------- */
    const CITY = 170;
    const cityGeo = new THREE.BoxGeometry(1, 1, 1);
    cityGeo.translate(0, 0.5, 0);
    const cityMat = new THREE.MeshStandardMaterial({
      color: 0x0a0f18, metalness: 0.75, roughness: 0.38,
      emissive: 0xffffff, emissiveMap: windowTex, emissiveIntensity: 0.7, envMapIntensity: 0.35
    });
    // Scale window UVs by each building's size so windows don't stretch on tall towers.
    cityMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        #if defined(USE_INSTANCING) && defined(USE_EMISSIVEMAP)
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vec3 an = abs(normal);
          vec2 fs = an.x > 0.5 ? sc.zy : (an.y > 0.5 ? vec2(0.0) : sc.xy);
          vEmissiveMapUv *= fs / vec2(6.0, 12.0);
        #endif`
      );
    };
    const city = new THREE.InstancedMesh(cityGeo, cityMat, CITY);
    const beaconPos: number[] = [];
    const tierMats: THREE.Matrix4[] = [];
    const mastMats: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < CITY; i++) {
      const a = Math.PI + 0.32 + Math.random() * (Math.PI - 0.64); // behind the stage
      let r = 55 + Math.random() * 55;
      // Keep the sky in front of the billboards clear: a tower that would stand closer to the camera than
      // the boards (z ≈ −37.6) inside their screen band is pushed back behind them. Towers at the screen
      // edges, which frame the stage, stay where they are.
      {
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (z > -44 && Math.abs(x) / (18 - z) < 0.98) r = Math.max(r, 48 / Math.abs(Math.sin(a)));
      }
      const h = 8 + Math.pow(Math.random(), 1.6) * 55;
      const w = 2 + Math.random() * 5, d = 2 + Math.random() * 5;
      dummy.position.set(Math.cos(a) * r, GROUND_Y - 0.5, Math.sin(a) * r);
      dummy.scale.set(w, h, d);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.updateMatrix();
      city.setMatrixAt(i, dummy.matrix);
      let top = GROUND_Y - 0.5 + h;
      // Setback tier on taller towers breaks up the boxy silhouette.
      if (h > 18 && Math.random() < 0.7) {
        const th = h * (0.12 + Math.random() * 0.2);
        dummy.position.y = top;
        dummy.scale.set(w * (0.5 + Math.random() * 0.25), th, d * (0.5 + Math.random() * 0.25));
        dummy.updateMatrix();
        tierMats.push(dummy.matrix.clone());
        top += th;
      }
      // Antenna mast with an aviation beacon on the tallest towers.
      if (h > 30) {
        const mh = 4 + Math.random() * 6;
        dummy.position.y = top;
        dummy.scale.set(1, mh, 1);
        dummy.updateMatrix();
        mastMats.push(dummy.matrix.clone());
        beaconPos.push(dummy.position.x, top + mh + 0.3, dummy.position.z);
      }
    }
    scene.add(city);
    const tiers = new THREE.InstancedMesh(cityGeo, cityMat, Math.max(1, tierMats.length));
    tierMats.forEach((m, i) => tiers.setMatrixAt(i, m));
    tiers.count = tierMats.length;
    scene.add(tiers);
    const mastGeo = new THREE.CylinderGeometry(0.1, 0.22, 1, 6);
    mastGeo.translate(0, 0.5, 0);
    const masts = new THREE.InstancedMesh(mastGeo, new THREE.MeshStandardMaterial({ color: 0x1a1f28, metalness: 0.8, roughness: 0.5 }), Math.max(1, mastMats.length));
    mastMats.forEach((m, i) => masts.setMatrixAt(i, m));
    masts.count = mastMats.length;
    scene.add(masts);
    const beaconGeo = new THREE.BufferGeometry();
    beaconGeo.setAttribute('position', new THREE.Float32BufferAttribute(beaconPos, 3));
    const beaconMat = new THREE.PointsMaterial({
      size: 1.4, map: glowTex, color: 0xff3a2a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    scene.add(new THREE.Points(beaconGeo, beaconMat));

    /* ---------- far sky: ringed planet, cloud banks, ground mist, air traffic ---------- */
    const cloudTex = makeCloudTexture();
    const ringTex = makeRingTexture();
    textures.push(cloudTex, ringTex);
    const rimCol = new THREE.Color(0x5fb8ff);
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(20, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: { uRim: { value: rimCol }, uLight: { value: new THREE.Vector3(0.8, 0.35, 0.45) } },
        vertexShader: PLANET_VERT,
        fragmentShader: PLANET_FRAG
      })
    );
    planet.position.set(-58, 40, -128);
    planet.rotation.set(0.3, 0.6, 0.2);
    scene.add(planet);
    const planetGlow = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), new THREE.MeshBasicMaterial({
      map: glowTex, color: rimCol.clone().multiplyScalar(0.45), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    }));
    planetGlow.position.set(-58, 40, -132);
    planetGlow.lookAt(0, 2, 18);
    scene.add(planetGlow);
    const planetRing = new THREE.Mesh(new THREE.RingGeometry(27, 42, 160), new THREE.MeshBasicMaterial({
      map: ringTex, color: 0xb9d4ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, fog: false
    }));
    planetRing.position.copy(planet.position);
    planetRing.rotation.set(1.2, 0.2, 0.35);
    scene.add(planetRing);

    const cloudLayers: THREE.Texture[] = [];
    for (let i = 0; i < 4; i++) {
      const tex = cloudTex.clone();
      tex.repeat.set(2.2, 1);
      tex.offset.set(Math.random(), 0);
      tex.needsUpdate = true;
      cloudLayers.push(tex);
      textures.push(tex);
      const cm = new THREE.Mesh(new THREE.PlaneGeometry(260, 34), new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x3a5378).multiplyScalar(0.9 - i * 0.12),
        alphaMap: tex, transparent: true, opacity: 0.55, depthWrite: false, fog: false
      }));
      cm.position.set((Math.random() - 0.5) * 30, 14 + i * 9, -145 + i * 4);
      scene.add(cm);
    }

    const mistLayers: THREE.Texture[] = [];
    [0.25, 0.7, 1.2].forEach((h, i) => {
      const tex = cloudTex.clone();
      tex.repeat.set(5, 5);
      tex.needsUpdate = true;
      mistLayers.push(tex);
      textures.push(tex);
      const mist = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshBasicMaterial({
        color: 0x7892b4, alphaMap: tex, transparent: true, opacity: 0.2 - i * 0.04, depthWrite: false
      }));
      mist.rotation.x = -Math.PI / 2;
      mist.position.y = GROUND_Y + h;
      mist.renderOrder = 2;
      scene.add(mist);
    });

    const CRAFT = 7;
    const craft = Array.from({ length: CRAFT }, () => ({
      y: 16 + Math.random() * 22,
      z: -45 - Math.random() * 70,
      speed: (0.004 + Math.random() * 0.006) * (Math.random() < 0.5 ? 1 : -1),
      phase: Math.random()
    }));
    const cGeo = new THREE.BufferGeometry();
    const cPos = new Float32Array(CRAFT * 6);
    const cCol = new Float32Array(CRAFT * 6);
    cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
    cGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
    const craftPts = new THREE.Points(cGeo, new THREE.PointsMaterial({
      size: 0.9, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    craftPts.frustumCulled = false;
    scene.add(craftPts);

    /* ---------- neon billboards across the skyline ---------- */
    // [title, subtitle, colour, x, y, z] — positioned in the open sky either side of the
    // centre column so the robots and hero text never cover them from the home camera.
    const BOARDS: [string, string, string, number, number, number][] = [
      ['RATCHET', 'NON-TECH ZONE', '#3fe0ff', -35, 15.2, -37.6],
      ['MEGATRON', 'PRESENTATION ARENA', '#ff3b3b', -20, 15.2, -37.6],
      ['BUMBLEBEE', '24-HOUR HACKATHON', '#ffd23a', 20, 15.2, -37.6],
      ['SHOCKWAVE', 'HANDS-ON WORKSHOPS', '#d05cff', 35, 15.2, -37.6]
    ];
    const boards: THREE.MeshBasicMaterial[] = [];
    const boardBright = new THREE.Color(0.6, 0.6, 0.6);
    const boardFrame = new THREE.MeshStandardMaterial({ color: 0x0c1017, metalness: 0.8, roughness: 0.5 });
    BOARDS.forEach(([title, sub, col, x, y, z]) => {
      const tex = makeBillboardTexture(title, sub, col);
      textures.push(tex);
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: boardBright.clone() });
      boards.push(mat);
      const sign = new THREE.Group();
      sign.position.set(x, y, z);
      sign.lookAt(0, 2.6, 18);
      scene.add(sign);
      sign.add(new THREE.Mesh(new THREE.PlaneGeometry(12, 6), mat));
      const back = new THREE.Mesh(new THREE.BoxGeometry(12.6, 6.6, 0.4), boardFrame);
      back.position.z = -0.25;
      sign.add(back);
      const poleH = y - 3 - GROUND_Y;
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.5, poleH, 0.5), boardFrame);
      pole.position.set(sign.position.x, GROUND_Y + poleH / 2, sign.position.z);
      scene.add(pole);
    });

    /* ---------- info + sponsor stands standing on the arena floor (home view) ---------- */
    const standMQ = window.matchMedia('(min-width: 768px) and (min-aspect-ratio: 6/5)');
    // Drawn at 2× (w, h stay the logical size) with full anisotropic filtering, so the small
    // labels stay sharp on the tilted floor stands even when the scene renders at a reduced scale.
    const liveCanvas = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w * 2;
      c.height = h * 2;
      const g = c.getContext('2d')!;
      g.scale(2, 2);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      textures.push(t);
      return { g, t, w, h };
    };
    type LiveCanvas = ReturnType<typeof liveCanvas>;
    const spaced = (g: CanvasRenderingContext2D, px: number) => {
      (g as unknown as { letterSpacing: string }).letterSpacing = px + 'px';
    };
    const panelBase = (cv: LiveCanvas) => {
      const { g, w, h } = cv;
      g.clearRect(0, 0, w, h);
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#1b2433');
      bg.addColorStop(0.5, '#0d1320');
      bg.addColorStop(1, '#05080f');
      g.fillStyle = bg;
      g.beginPath();
      g.roundRect(4, 4, w - 8, h - 8, 22);
      g.fill();
      g.strokeStyle = 'rgba(148,163,184,0.45)';
      g.lineWidth = 4;
      g.stroke();
      g.strokeStyle = 'rgba(103,232,249,0.85)';
      g.lineWidth = 6;
      const L = 46, m = 18;
      [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]].forEach(([x, y, sx, sy]) => {
        g.beginPath();
        g.moveTo(x, y + sy * L);
        g.lineTo(x, y);
        g.lineTo(x + sx * L, y);
        g.stroke();
      });
    };
    const fontFace = '"Inter", ui-sans-serif, sans-serif';
    const infoCv = liveCanvas(1024, 648);
    const drawInfo = () => {
      panelBase(infoCv);
      const { g } = infoCv;
      g.textBaseline = 'alphabetic';
      g.textAlign = 'left';
      const section = (y: number, label: string, labelCol: string, value: string, valueCol: string, sub: string) => {
        spaced(g, 7);
        g.font = `700 32px ${fontFace}`;
        g.fillStyle = labelCol;
        g.fillText(label, 64, y);
        spaced(g, 1);
        g.font = `800 72px ${fontFace}`;
        g.fillStyle = valueCol;
        g.fillText(value, 60, y + 88);
        spaced(g, 5);
        g.font = `600 27px ${fontFace}`;
        g.fillStyle = 'rgba(176,190,210,0.9)';
        g.fillText(sub, 64, y + 134);
      };
      section(92, 'SECTOR COORDINATES', 'rgba(103,232,249,0.9)', '11.0782° N, 77.1386° E', '#ecfeff', 'KPRIET · COIMBATORE');
      g.strokeStyle = 'rgba(148,163,184,0.25)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(60, 320);
      g.lineTo(964, 320);
      g.stroke();
      section(398, 'EVENT DATES', 'rgba(252,211,77,0.95)', 'FEB 5  —  FEB 6, 2027', '#fef3c7', 'FRIDAY & SATURDAY · KPRIET');
      spaced(g, 0);
      infoCv.t.needsUpdate = true;
    };
    // Announcement board: the latest two announcements posted from the admin panel (boardFeed), redrawn
    // only when they change; "No Announcements Yet" when there are none.
    const sponsorCv = liveCanvas(1024, 734);   // same shape as its stand face (4.05 x 2.9)
    const drawSponsor = () => {
      panelBase(sponsorCv);
      const { g, w } = sponsorCv;
      g.textBaseline = 'alphabetic';
      g.textAlign = 'center';
      spaced(g, 14);
      g.font = `700 42px ${fontFace}`;
      g.fillStyle = 'rgba(252,211,77,0.95)';
      g.fillText('ANNOUNCEMENTS', w / 2, 104);
      spaced(g, 0);
      g.fillStyle = 'rgba(252,211,77,0.45)';
      g.fillRect(w / 2 - 110, 128, 220, 4);
      const items = boardFeed.items.slice(0, 2);
      if (!items.length) {
        g.font = `700 70px ${fontFace}`;
        g.fillStyle = 'rgba(203,213,225,0.88)';
        g.fillText('No Announcements Yet', w / 2, 420);
        g.font = `500 32px ${fontFace}`;
        g.fillStyle = 'rgba(148,163,184,0.78)';
        spaced(g, 5);
        g.fillText('UPDATES WILL APPEAR HERE', w / 2, 490);
        spaced(g, 0);
      } else {
        g.textAlign = 'left';
        const maxW = w - 150;
        const wrap = (text: string, maxLines: number) => {
          const words = text.replace(/\s+/g, ' ').trim().split(' ');
          const lines: string[] = [];
          let cur = '';
          for (let i = 0; i < words.length; i++) {
            const next = cur ? `${cur} ${words[i]}` : words[i];
            if (g.measureText(next).width <= maxW) { cur = next; continue; }
            if (lines.length === maxLines - 1) { cur = next; break; }
            lines.push(cur || words[i]);
            cur = cur ? words[i] : '';
          }
          if (cur) lines.push(cur);
          let last = lines[maxLines - 1];
          if (last !== undefined && (lines.length > maxLines || g.measureText(last).width > maxW || words.join(' ').length > lines.join(' ').length)) {
            while (last.length && g.measureText(last + '…').width > maxW) last = last.slice(0, -1);
            if (last.includes(' ')) last = last.slice(0, last.lastIndexOf(' '));   // end on a whole word
            lines[maxLines - 1] = last.trimEnd() + '…';
          }
          return lines.slice(0, maxLines);
        };
        let y = items.length === 1 ? 250 : 210;
        items.forEach((it, i) => {
          spaced(g, 4);
          g.font = `700 28px ${fontFace}`;
          g.fillStyle = i === 0 ? 'rgba(252,211,77,0.95)' : 'rgba(148,163,184,0.85)';
          g.fillText(`${i === 0 ? 'NEW  ·  ' : ''}${it.date}`, 78, y);
          spaced(g, 0);
          g.font = `600 ${items.length === 1 ? 54 : 46}px ${fontFace}`;
          g.fillStyle = '#f1f5f9';
          const lh = items.length === 1 ? 70 : 58;
          const lines = wrap(it.message, items.length === 1 ? 5 : 3);
          lines.forEach((ln, k) => g.fillText(ln, 76, y + 60 + k * lh));
          // gold tick beside each item
          g.fillStyle = i === 0 ? 'rgba(252,211,77,0.9)' : 'rgba(100,116,139,0.7)';
          g.fillRect(52, y - 22, 6, 34 + lines.length * lh);
          y += 60 + lines.length * lh + 40;
        });
      }
      sponsorCv.t.needsUpdate = true;
    };
    drawInfo();
    drawSponsor();
    boardFeed.redraw = () => { drawSponsor(); redrawOnce = true; };
   
    document.fonts?.load(`700 70px Inter`).then(() => { drawInfo(); drawSponsor(); }).catch(() => {});

    const standGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x67e8f9).multiplyScalar(2.2) });
    const standMetal = new THREE.MeshStandardMaterial({ color: 0x9aa4b2, metalness: 0.95, roughness: 0.3 });
    const makeStand = (cv: LiveCanvas, w: number, h: number) => {
      const grp = new THREE.Group();
      const postH = 0.7;
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: cv.t, transparent: true, color: new THREE.Color(0.92, 0.92, 0.92), fog: false, toneMapped: false })
      );
      face.position.set(0, postH + h / 2, 0.06);
      grp.add(face);
      const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.1), boardFrame);
      back.position.set(0, postH + h / 2, 0);
      grp.add(back);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.04, 0.04), standGlow);
      strip.position.set(0, postH + h + 0.03, 0.08);
      grp.add(strip);
      [-1, 1].forEach((s) => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, postH + 0.1, 12), standMetal);
        post.position.set(s * w * 0.31, (postH + 0.1) / 2, -0.02);
        post.castShadow = true;
        grp.add(post);
      });
      const base = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.1, 0.55), standMetal);
      base.position.set(0, 0.05, -0.02);
      base.castShadow = true;
      grp.add(base);
      grp.position.y = GROUND_Y;
      scene.add(grp);
      return grp;
    };
    const STAND_DEPTH = 13;
    const STAND_W = 4.05;
    const stands = [
      { grp: makeStand(infoCv, STAND_W, 2.56), side: -1 },
      { grp: makeStand(sponsorCv, STAND_W, 2.9), side: 1 }
    ];

    /* ---------- off-stage key spots (no visible towers) ---------- */
    if (!lite) [-1, 1].forEach((s) => {
      const spot = new THREE.SpotLight(s > 0 ? 0x9fd4ff : 0xffc27a, 200, 50, 0.32, 0.7, 1.5);
      spot.position.set(s * 24, GROUND_Y + 13.6, -9);
      spot.target.position.set(0, GROUND_Y + 1, 0);
      scene.add(spot, spot.target);
    });

    /* ---------- sweeping searchlights ---------- */
    const beamGeo = new THREE.CylinderGeometry(4.5, 0.35, 70, 40, 1, true);
    beamGeo.translate(0, 35, 0);
    const beams: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; tilt: number; phase: number; warm: boolean }[] = [];
    [-26, 26].forEach((x, i) => {
      const warm = i % 2 === 0;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(warm ? DEFAULT_ACCENT : 0x6fc8ff) },
          uIntensity: { value: 0.035 }
        },
        vertexShader: BEAM_VERT,
        fragmentShader: BEAM_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(beamGeo, mat);
      mesh.position.set(x, GROUND_Y, -32 + Math.abs(x) * 0.15);
      mesh.rotation.x = -0.15;
      scene.add(mesh);
      beams.push({ mesh, mat, tilt: x > 0 ? 0.28 : -0.28, phase: i * 1.7, warm });
    });

    /* ---------- backlit energy gate ---------- */
    const gate = new THREE.Group();
    gate.position.set(0, GROUND_Y + 5.2, -12);
    scene.add(gate);
    const gateMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(DEFAULT_ACCENT).multiplyScalar(1.6), transparent: true, opacity: 0.85 });
    gate.add(new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.045, 10, 220), gateMat));
    const segs = new THREE.Group();
    gate.add(segs);
    const segMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fd8ff).multiplyScalar(1.6), transparent: true, opacity: 0.7 });
    for (let i = 0; i < 14; i++) {
      const seg = new THREE.Mesh(new THREE.TorusGeometry(7.9, 0.03, 6, 20, 0.28), segMat);
      seg.rotation.z = (i / 14) * Math.PI * 2;
      segs.add(seg);
    }
    const gateGlowMat = new THREE.MeshBasicMaterial({
      map: glowTex, color: new THREE.Color(DEFAULT_ACCENT).multiplyScalar(0.32),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    });
    const gateGlow = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), gateGlowMat);
    gateGlow.position.z = -1;
    gate.add(gateGlow);

    /* ---------- raised dais for heroes staged above the floor ---------- */
    const stageMetal = new THREE.MeshStandardMaterial({
      color: 0x14171d, metalness: 0.9, roughness: 0.85, roughnessMap: grimeTex, bumpMap: panelTex, bumpScale: 0.6
    });
    const daisEdge = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fd8ff).multiplyScalar(1.5) });
    const addDais = (x: number, z: number, hgt: number) => {
      const dais = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.9, hgt, 6), stageMetal);
      dais.position.set(x, GROUND_Y + hgt / 2, z);
      dais.castShadow = true;
      dais.receiveShadow = true;
      scene.add(dais);
      const edge = new THREE.Mesh(new THREE.TorusGeometry(2.42, 0.03, 6, 6), daisEdge);
      edge.rotation.x = Math.PI / 2;
      edge.position.set(x, GROUND_Y + hgt + 0.01, z);
      scene.add(edge);
    };
    HEROES.filter((h) => h.layout.y).forEach((h) => addDais(h.layout.x, h.layout.z, h.layout.y!));

    /* ---------- mech builder ---------- */
    type Panel = {
      obj: THREE.Object3D; p0: THREE.Vector3; r0: THREE.Euler;
      target: THREE.Vector3; mid: THREE.Vector3; spin: THREE.Vector3; delay: number;
    };
    type FoldJoint = { obj: THREE.Object3D; rest: THREE.Euler; fold: THREE.Euler; from: number; to: number };
    type HeroRec = {
      group: THREE.Group;          // the hero as placed in the world
      rig: THREE.Group;            // robot, pivots at the pelvis to fold into vehicle mode
      veh: THREE.Group;            // vehicle-mode shell (only shown during the intro)
      panels: Panel[];
      wheels: { obj: THREE.Object3D; r: number }[];
      foldJoints: FoldJoint[];
      headRestY: number;
      siren: THREE.MeshStandardMaterial[] | null;
      vehicle: VehicleKind;
      vehMats: THREE.MeshStandardMaterial[];   // vehicle finishes that get their own, stronger reflections
      materials: THREE.Material[];
      emissives: THREE.MeshStandardMaterial[];
      ring: THREE.Mesh;
      introStart: number;
      introFrom: number;   // drive-in start x (world units)
      introTo: number;     // where it stops and transforms
      introCam: boolean;   // hero-page intro moves the camera; events-stage intro keeps the home view
      stageHidden: boolean;  // faded out by the events stage: frozen where it left, snaps home when the stage ends
      wasStaged: boolean;    // on the events stage last frame
      locked: boolean;
      head: THREE.Object3D;
      phase: number;
      baseY: number;
      // Joints + live offsets for the per-event idle "action" animation.
      act: {
        shoulders: { s: number; obj: THREE.Object3D; rest: THREE.Euler }[];
        elbows: { s: number; obj: THREE.Object3D; rest: THREE.Euler }[];
        cannon: { obj: THREE.Object3D; rest: THREE.Euler } | null;
        rigRestY: number;
        headYaw: number;
        headPitch: number;
      };
    };
    const records: Record<string, HeroRec> = {};
    const gltfLoader = new GLTFLoader();

    const buildHero = (hero: Hero): HeroRec => {
      const c = hero.colors;
      const f = hero.features;
      const paintMetal = hero.key === 'megatron' ? 0.85 : 0.45;

      // Low tier: standard shading (no clear-coat lobe) and no bump maps — the costliest per-pixel work.
      const paint = lite
        ? new THREE.MeshStandardMaterial({
          color: c.primary, map: dirtTex, metalness: paintMetal, roughness: 0.42, roughnessMap: grimeTex,
          envMapIntensity: 1.3, transparent: true, opacity: 1
        })
        : new THREE.MeshPhysicalMaterial({
          color: c.primary, map: dirtTex, metalness: paintMetal, roughness: 0.42, roughnessMap: grimeTex,
          bumpMap: panelTex, bumpScale: 0.3, clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 1.3,
          transparent: true, opacity: 1
        });
      const bump = (scale: number) => (lite ? {} : { bumpMap: panelTex, bumpScale: scale });
      const accent = paint.clone();
      accent.color.setHex(c.secondary);
      const steel = new THREE.MeshStandardMaterial({
        color: c.metal, map: dirtTex, metalness: 1, roughness: 0.72, roughnessMap: grimeTex,
        ...bump(0.3), envMapIntensity: 1.2, transparent: true, opacity: 1
      });
      const frame = new THREE.MeshStandardMaterial({
        color: 0x16191e, metalness: 0.9, roughness: 0.95, roughnessMap: grimeTex,
        ...bump(0.6), envMapIntensity: 0.9, transparent: true, opacity: 1
      });
      const chrome = new THREE.MeshStandardMaterial({
        color: 0xc8cdd4, metalness: 1, roughness: 0.32, roughnessMap: grimeTex, envMapIntensity: 1.5, transparent: true, opacity: 1
      });
      const rubber = new THREE.MeshStandardMaterial({
        color: 0x0b0b0d, metalness: 0, roughness: 0.92, ...bump(0.2), transparent: true, opacity: 1
      });
      const glass = new THREE.MeshPhysicalMaterial({
        color: 0x0a1822, metalness: 0.2, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.15,
        envMapIntensity: 2.2, transparent: true, opacity: 0.85
      });
      const eyeMat = new THREE.MeshStandardMaterial({ color: c.visor, emissive: c.visor, emissiveIntensity: 2.4, roughness: 0.2, transparent: true, opacity: 1 });
      const glowMat = new THREE.MeshStandardMaterial({ color: c.glow, emissive: c.glow, emissiveIntensity: 1.5, roughness: 0.3, transparent: true, opacity: 1 });
      const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff1d6, emissive: 0xfff1d6, emissiveIntensity: 1.8, roughness: 0.35, transparent: true, opacity: 1 });
      const poolMat = new THREE.MeshBasicMaterial({
        map: glowTex, color: new THREE.Color(c.glow).multiplyScalar(0.32),
        transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false
      });
      const materials: THREE.Material[] = [paint, accent, steel, frame, chrome, rubber, glass, eyeMat, glowMat, lampMat, poolMat];
      const emissives: THREE.MeshStandardMaterial[] = [eyeMat, glowMat, lampMat];

      // outer = the hero as placed in the world (drives in as a vehicle on the intro);
      // rig pivots at the pelvis so the robot can fold down into vehicle mode.
      const outer = new THREE.Group();
      const rig = new THREE.Group();
      rig.position.y = 3.9;
      outer.add(rig);
      const root = new THREE.Group();
      root.position.y = -3.9;
      rig.add(root);
      const foldJoints: FoldJoint[] = [];
      const addFold = (obj: THREE.Object3D, fold: THREE.Euler, from: number, to: number) =>
        foldJoints.push({ obj, rest: obj.rotation.clone(), fold, from, to });

      const outline = (pts: number[][]) => {
        const s = new THREE.Shape();
        s.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
        s.closePath();
        return s;
      };
      // Faceted armour plate: extruded outline with a rolled chamfer that catches highlights.
      const plateGeo = (pts: number[][], depth: number, bevel = 0.035) => {
        const geo = new THREE.ExtrudeGeometry(outline(pts), {
          depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 1
        });
        geo.center();
        return geo;
      };
      const put = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, p = [0, 0, 0], r = [0, 0, 0]) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(p[0], p[1], p[2]);
        m.rotation.set(r[0], r[1], r[2]);
        m.castShadow = true;
        m.receiveShadow = true;
        parent.add(m);
        return m;
      };
      const plate = (pts: number[][], depth: number, mat: THREE.Material, parent: THREE.Object3D, p = [0, 0, 0], r = [0, 0, 0], s = 1, bevel = 0.035) =>
        put(plateGeo(pts.map(([x, y]) => [x * s, y]), depth, bevel), mat, parent, p, r);
      const joint = (parent: THREE.Object3D, p = [0, 0, 0], r = [0, 0, 0]) => {
        const j = new THREE.Group();
        j.position.set(p[0], p[1], p[2]);
        j.rotation.set(r[0], r[1], r[2]);
        parent.add(j);
        return j;
      };
      const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
      const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);
      const SIDES = [-1, 1];
      const hose = (pts: number[][], r: number, parent: THREE.Object3D) =>
        put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z))), 24, r, 8, false), rubber, parent);
      const boltGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.035, 8);
      const bolts = (parent: THREE.Object3D, pts: number[][]) =>
        pts.forEach(([x, y, z]) => put(boltGeo, chrome, parent, [x, y, z], [Math.PI / 2, 0, 0]));

      /* -- pelvis & exposed waist mechanics -- */
      plate([[-0.78, 0.22], [0.78, 0.22], [0.62, -0.18], [0.22, -0.34], [-0.22, -0.34], [-0.62, -0.18]], 0.95, paint, root, [0, 3.95, 0]);
      plate([[-0.2, 0.18], [0.2, 0.18], [0.12, -0.22], [-0.12, -0.22]], 0.2, steel, root, [0, 3.82, 0.52]);
      put(cyl(0.2, 0.26, 0.75, 12), frame, root, [0, 4.5, -0.08]);
      for (let i = 0; i < 3; i++) {
        plate([[-0.46, 0.07], [0.46, 0.07], [0.4, -0.07], [-0.4, -0.07]], 0.22, steel, root, [0, 4.28 + i * 0.2, 0.22], [0.05, 0, 0]);
      }
      SIDES.forEach((s) => {
        put(cyl(0.045, 0.045, 0.8, 8), chrome, root, [s * 0.34, 4.5, 0.08], [0, 0, s * 0.12]);
        put(box(0.2, 0.55, 0.5), frame, root, [s * 0.56, 4.5, -0.05]);
      });

      /* -- chest -- */
      put(box(2.0, 1.35, 1.05), frame, root, [0, 5.35, -0.08]);
      const PEC = [[-0.55, 0.5], [0.58, 0.56], [0.64, 0.02], [0.38, -0.52], [-0.42, -0.56], [-0.6, -0.12]];
      SIDES.forEach((s) => {
        plate(PEC, 0.24, paint, root, [s * 0.58, 5.52, 0.52], [-0.08, s * 0.2, 0], s);
        for (let k = 0; k < 3; k++) {
          plate([[-0.3, 0.08], [0.3, 0.1], [0.28, -0.08], [-0.3, -0.08]], 0.12, frame, root, [s * 1.02, 4.95 + k * 0.24, -0.05], [0, s * Math.PI / 2, 0]);
        }
        plate([[-0.55, 0.13], [0.58, 0.2], [0.52, -0.12], [-0.5, -0.14]], 0.95, paint, root, [s * 0.72, 6.06, -0.02], [0, 0, s * -0.14], s);
      });
      plate([[-0.16, 0.52], [0.16, 0.52], [0.1, -0.62], [-0.1, -0.62]], 0.3, steel, root, [0, 5.42, 0.58]);
      plate([[-0.9, 0.6], [0.9, 0.6], [0.7, -0.6], [-0.7, -0.6]], 0.25, frame, root, [0, 5.4, -0.68]);
      put(cyl(0.2, 0.24, 0.18, 6), chrome, root, [0, 4.86, 0.62], [Math.PI / 2, 0, 0]);
      put(cyl(0.13, 0.13, 0.1, 20), glowMat, root, [0, 4.86, 0.7], [Math.PI / 2, 0, 0]);

      if (f.stripes) {
        SIDES.forEach((s) => plate([[-0.07, 0.5], [0.07, 0.5], [0.07, -0.5], [-0.07, -0.5]], 0.03, accent, root, [s * 0.26, 5.52, 0.755], [-0.08, s * 0.2, 0], s, 0.01));
      }
      if (f.headlights) {
        SIDES.forEach((s) => put(box(0.24, 0.1, 0.06), lampMat, root, [s * 0.76, 5.06, 0.66], [0, s * 0.2, 0]));
      }
      if (f.medicCross) {
        plate([[-0.06, 0.2], [0.06, 0.2], [0.06, -0.2], [-0.06, -0.2]], 0.02, accent, root, [-0.62, 5.6, 0.7], [-0.08, -0.2, 0], 1, 0.008);
        plate([[-0.2, 0.06], [0.2, 0.06], [0.2, -0.06], [-0.2, -0.06]], 0.02, accent, root, [-0.62, 5.6, 0.7], [-0.08, -0.2, 0], 1, 0.008);
      }
      if (f.spikes) {
        SIDES.forEach((s) => {
          for (let k = 0; k < 3; k++) {
            plate([[-0.08, 0.6], [0.02, 0.62], [0.12, -0.5], [-0.12, -0.5]], 0.1, steel, root,
              [s * (0.35 + k * 0.3), 6.1 + k * 0.1, -0.7], [-0.5, 0, s * -0.2 * (k + 1)], s);
          }
        });
      }
      if (f.doorWings) {
        SIDES.forEach((s) => {
          const w = joint(root, [s * 0.95, 5.7, -0.62], [0.12, s * 0.55, s * -0.32]);
          plate([[-0.46, 0.82], [0.52, 0.76], [0.56, -0.62], [-0.42, -0.72]], 0.08, paint, w, [0, 0, 0], [0, 0, 0], s);
          plate([[-0.36, 0.7], [0.44, 0.66], [0.46, 0.12], [-0.34, 0.14]], 0.03, glass, w, [s * 0.03, 0.02, 0.06], [0, 0, 0], s, 0.01);
        });
      }

      /* -- hydraulics & vents -- */
      SIDES.forEach((s) => {
        hose([[s * 0.42, 4.78, -0.25], [s * 0.78, 4.45, -0.1], [s * 0.6, 4.05, -0.28]], 0.05, root);
        hose([[s * 0.3, 4.78, -0.35], [s * 0.55, 4.4, -0.42], [s * 0.4, 4.02, -0.38]], 0.04, root);
        hose([[s * 0.14, 6.05, -0.18], [s * 0.2, 6.25, -0.12], [s * 0.12, 6.48, -0.05]], 0.035, root);
        for (let k = 0; k < 3; k++) put(box(0.3, 0.035, 0.05), frame, root, [s * 0.86, 5.2 + k * 0.08, 0.66], [0, s * 0.2, 0]);
      });

      /* -- power-pack on the back -- */
      put(box(1.3, 1.1, 0.45), frame, root, [0, 5.35, -0.95]);
      SIDES.forEach((s) => {
        put(cyl(0.16, 0.2, 0.9, 12), steel, root, [s * 0.42, 5.55, -1.2]);
        put(cyl(0.12, 0.12, 0.06, 12), glowMat, root, [s * 0.42, 5.08, -1.2]);
      });
      for (let k = 0; k < 4; k++) put(box(0.9, 0.05, 0.08), steel, root, [0, 5.0 + k * 0.18, -1.2]);

      /* -- arms -- */
      // Joints captured so the render loop can animate a per-event idle "action".
      const actShoulders: { s: number; obj: THREE.Object3D; rest: THREE.Euler }[] = [];
      const actElbows: { s: number; obj: THREE.Object3D; rest: THREE.Euler }[] = [];
      let actCannon: { obj: THREE.Object3D; rest: THREE.Euler } | null = null;
      SIDES.forEach((s) => {
        const cannonArm = !!f.cannon && s === 1;
        const sh = joint(root, [s * 1.5, 5.78, -0.02],
          [cannonArm ? -0.6 : (s > 0 ? 0.06 : -0.1), 0, s * (cannonArm ? 0.1 : 0.17)]);
        addFold(sh, new THREE.Euler(0.1, 0, s * 0.02), 0.45, 0.95);
        actShoulders.push({ s, obj: sh, rest: sh.rotation.clone() });
        put(new THREE.SphereGeometry(0.3, 28, 20), frame, sh);
        plate([[-0.38, 0.42], [0.5, 0.52], [0.72, 0.1], [0.6, -0.38], [-0.22, -0.3]], 1.15, paint, sh, [s * 0.22, 0.18, 0], [0, 0, 0], s);
        plate([[-0.3, 0.08], [0.62, 0.14], [0.58, -0.06], [-0.3, -0.08]], 1.22, steel, sh, [s * 0.26, 0.66, 0], [0, 0, s * 0.18], s);
        plate([[-0.3, 0.3], [0.4, 0.34], [0.5, 0.05], [0.4, -0.25], [-0.15, -0.2]], 0.05, steel, sh, [s * 0.22, 0.18, 0.65], [0, 0, 0], s, 0.015);
        bolts(sh, [[s * -0.24, 0.5, 0.625], [s * 0.54, 0.56, 0.625], [s * 0.7, 0.2, 0.625], [s * 0.55, -0.18, 0.625], [s * -0.12, -0.14, 0.625]]);
        if (f.spikes) {
          for (let k = 0; k < 3; k++) {
            put(new THREE.ConeGeometry(0.09, 0.55, 5), steel, sh, [s * (0.15 + k * 0.22), 0.85 + k * 0.05, -0.25 + k * 0.25], [0.2, 0, s * (-0.5 - k * 0.1)]);
          }
        }
        if (f.lightBar) {
          const col = s > 0 ? 0x2b6cff : 0xff2020;
          const lb = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 3, transparent: true, opacity: 1 });
          materials.push(lb);
          emissives.push(lb);
          put(box(0.55, 0.11, 0.2), lb, sh, [s * 0.3, 0.8, 0.15]);
        }
        // upper arm
        put(cyl(0.24, 0.2, 1.05, 24), frame, sh, [0, -0.62, 0]);
        plate([[-0.18, 0.45], [0.2, 0.42], [0.24, -0.42], [-0.2, -0.46]], 0.5, paint, sh, [s * 0.12, -0.66, 0.02], [0, 0, 0], s);
        put(cyl(0.04, 0.04, 0.9, 8), chrome, sh, [-s * 0.12, -0.62, 0.2]);
        // elbow + forearm
        const el = joint(sh, [0, -1.22, 0], [cannonArm ? -0.4 : (s > 0 ? -0.35 : -0.52), 0, 0]);
        addFold(el, new THREE.Euler(2.2, 0, 0), 0.5, 1.0);
        actElbows.push({ s, obj: el, rest: el.rotation.clone() });
        put(cyl(0.2, 0.2, 0.46, 14), frame, el, [0, 0, 0], [0, 0, Math.PI / 2]);
        put(new THREE.TorusGeometry(0.13, 0.03, 8, 20), glowMat, el, [s * 0.24, 0, 0], [0, Math.PI / 2, 0]);
        plate([[-0.14, 0.18], [0.14, 0.18], [0.18, -0.12], [-0.18, -0.12]], 0.3, steel, el, [0, 0.02, -0.2], [-0.3, 0, 0]);
        put(box(0.4, 1.0, 0.44), frame, el, [0, -0.58, 0]);
        plate([[-0.28, 0.5], [0.3, 0.56], [0.36, -0.38], [0.12, -0.56], [-0.3, -0.46]], 0.56, paint, el, [s * 0.07, -0.58, 0.02], [0, 0, 0], s);
        plate([[-0.16, 0.36], [0.18, 0.4], [0.22, -0.26], [-0.18, -0.3]], 0.04, steel, el, [s * 0.07, -0.55, 0.36], [0, 0, 0], s, 0.012);
        hose([[-s * 0.2, -0.1, -0.2], [-s * 0.3, -0.55, -0.3], [-s * 0.18, -1.0, -0.2]], 0.04, el);
        [0.2, -0.2].forEach((z) => put(cyl(0.035, 0.035, 0.85, 8), chrome, el, [-s * 0.16, -0.58, z]));
        if (cannonArm) {
          const cn = joint(el, [0, -1.1, 0]);
          actCannon = { obj: cn, rest: cn.rotation.clone() };
          put(cyl(0.3, 0.34, 1.5, 20), accent, cn, [0, -0.55, 0]);
          put(cyl(0.36, 0.36, 0.35, 20), steel, cn, [0, -0.05, 0]);
          put(cyl(0.34, 0.3, 0.25, 20), steel, cn, [0, -1.35, 0]);
          put(cyl(0.2, 0.24, 0.12, 20), glowMat, cn, [0, -1.5, 0]);
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            put(cyl(0.035, 0.035, 1.2, 6), chrome, cn, [Math.cos(a) * 0.36, -0.6, Math.sin(a) * 0.36]);
          }
        } else {
          const hd = joint(el, [0, -1.12, 0.02]);
          put(box(0.36, 0.34, 0.42), frame, hd);
          plate([[-0.2, 0.1], [0.2, 0.12], [0.2, -0.1], [-0.2, -0.1]], 0.44, steel, hd, [0, 0.1, 0]);
          for (let k = 0; k < 4; k++) put(box(0.08, 0.2, 0.1), frame, hd, [-0.13 + k * 0.087, -0.22, 0.12], [0.5, 0, 0]);
          put(box(0.1, 0.22, 0.1), frame, hd, [s * 0.2, -0.05, 0.15], [0.3, 0, s * 0.4]);
        }
      });

      /* -- legs -- */
      SIDES.forEach((s) => {
        const hipX = s > 0 ? -0.07 : 0.05;
        const hipZ = s * 0.07;
        const hip = joint(root, [s * 0.5, 3.78, 0], [hipX, 0, hipZ]);
        addFold(hip, new THREE.Euler(0, 0, 0), 0.3, 0.85);
        put(new THREE.SphereGeometry(0.28, 28, 20), frame, hip);
        put(cyl(0.26, 0.22, 1.2, 24), frame, hip, [0, -0.72, -0.04]);
        plate([[-0.33, 0.6], [0.36, 0.64], [0.32, -0.55], [-0.28, -0.62]], 0.64, paint, hip, [s * 0.03, -0.72, 0.06], [0, 0, 0], s);
        plate([[-0.2, 0.4], [0.22, 0.42], [0.2, -0.36], [-0.17, -0.4]], 0.05, steel, hip, [s * 0.03, -0.7, 0.44], [0, 0, 0], s, 0.012);
        put(cyl(0.05, 0.05, 1.0, 8), chrome, hip, [-s * 0.15, -0.72, -0.3]);
        const knee = joint(hip, [0, -1.45, 0]);
        addFold(knee, new THREE.Euler(2.5, 0, 0), 0.3, 0.85);
        put(cyl(0.2, 0.2, 0.5, 14), frame, knee, [0, 0, 0], [0, 0, Math.PI / 2]);
        put(new THREE.TorusGeometry(0.13, 0.03, 8, 20), glowMat, knee, [s * 0.26, 0, 0], [0, Math.PI / 2, 0]);
        plate([[-0.26, 0.24], [0.26, 0.24], [0.2, -0.14], [0, -0.3], [-0.2, -0.14]], 0.26, steel, knee, [0, 0.02, 0.3]);
        plate([[-0.36, 0.8], [0.36, 0.8], [0.44, -0.3], [0.32, -0.86], [-0.32, -0.86], [-0.44, -0.3]], 0.78, paint, knee, [0, -1.0, 0.04]);
        plate([[-0.18, 0.45], [0.18, 0.45], [0.14, -0.45], [-0.14, -0.45]], 0.08, steel, knee, [0, -0.85, 0.47]);
        if (f.wheels) {
          put(cyl(0.4, 0.4, 0.28, 28), rubber, knee, [s * 0.44, -1.1, -0.3], [0, 0, Math.PI / 2]);
          put(cyl(0.24, 0.24, 0.3, 16), chrome, knee, [s * 0.46, -1.1, -0.3], [0, 0, Math.PI / 2]);
        }
        hose([[s * 0.12, 0.35, -0.28], [s * 0.2, -0.1, -0.5], [s * 0.1, -0.7, -0.42]], 0.045, knee);
        bolts(knee, [[0.3, -0.4, 0.48], [-0.3, -0.4, 0.48], [0.28, -1.5, 0.48], [-0.28, -1.5, 0.48]]);
        const ankle = joint(knee, [0, -1.95, 0], [-hipX, 0, -hipZ]);
        put(new THREE.SphereGeometry(0.17, 24, 16), frame, ankle);
        put(plateGeo([[-0.48, 0.0], [0.78, 0.0], [0.84, 0.12], [0.38, 0.34], [-0.32, 0.36], [-0.52, 0.14]], 0.62), accent, ankle, [0, -0.17, 0.15], [0, -Math.PI / 2, 0]);
        [-0.2, 0.2].forEach((x) => put(box(0.18, 0.12, 0.22), steel, ankle, [x, -0.33, 0.95]));
      });

      /* -- neck & head -- */
      put(cyl(0.2, 0.26, 0.4, 12), frame, root, [0, 6.28, -0.02]);
      const head = joint(root, [0, 6.68, 0.05]);
      if (f.singleEye) {
        plate([[-0.34, 0.3], [0.34, 0.3], [0.4, -0.05], [0.3, -0.36], [-0.3, -0.36], [-0.4, -0.05]], 0.78, paint, head);
        put(cyl(0.2, 0.2, 0.1, 28), frame, head, [0, -0.02, 0.42], [Math.PI / 2, 0, 0]);
        put(cyl(0.155, 0.155, 0.08, 28), eyeMat, head, [0, -0.02, 0.46], [Math.PI / 2, 0, 0]);
        put(new THREE.TorusGeometry(0.2, 0.03, 8, 28), chrome, head, [0, -0.02, 0.47]);
      } else {
        plate([[-0.3, 0.34], [0.3, 0.34], [0.37, 0.04], [0.31, -0.3], [0.12, -0.4], [-0.12, -0.4], [-0.31, -0.3], [-0.37, 0.04]], 0.74, paint, head);
        plate([[-0.22, 0.02], [0.22, 0.02], [0.18, -0.2], [0.07, -0.29], [-0.07, -0.29], [-0.18, -0.2]], 0.12, steel, head, [0, -0.08, 0.4]);
        plate([[-0.33, 0.06], [0.33, 0.06], [0.29, -0.05], [-0.29, -0.05]], 0.22, steel, head, [0, 0.19, 0.36], [-0.35, 0, 0]);
        SIDES.forEach((s) => plate([[-0.11, 0.028], [0.1, 0.042], [0.12, -0.028], [-0.1, -0.03]], 0.05, eyeMat, head, [s * 0.12, 0.08, 0.41], [0, 0, s * 0.14], s, 0.01));
      }
      SIDES.forEach((s) => plate([[-0.1, 0.24], [0.12, 0.3], [0.16, -0.16], [-0.1, -0.2]], 0.07, steel, head, [s * 0.4, 0.04, 0.02], [0, s * 1.35, 0], s));
      put(box(0.08, 0.16, 0.62), steel, head, [0, 0.4, 0.02]);
      if (f.horns) SIDES.forEach((s) => put(new THREE.ConeGeometry(0.1, 0.8, 6), steel, head, [s * 0.34, 0.5, -0.1], [-0.5, 0, s * -0.6]));
      if (f.earHorns) SIDES.forEach((s) => put(box(0.06, 0.36, 0.1), steel, head, [s * 0.34, 0.42, 0], [0, 0, s * -0.25]));
      if (f.tallAntennae) {
        SIDES.forEach((s) => plate([[-0.05, 0.55], [0.05, 0.55], [0.09, -0.45], [-0.09, -0.45]], 0.12, paint, head, [s * 0.34, 0.62, -0.08], [0.15, 0, s * -0.18], s));
      }

      /* -- contact shadow, light pool + ring on the floor (stay flat while the robot folds) -- */
      const shadowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false });
      materials.push(shadowMat);
      const contact = put(new THREE.PlaneGeometry(4.6, 4.6), shadowMat, outer, [0, 0.05, 0.05], [-Math.PI / 2, 0, 0]);
      contact.castShadow = false;
      contact.receiveShadow = false;
      contact.renderOrder = 3;
      const pool = put(new THREE.PlaneGeometry(5.2, 5.2), poolMat, outer, [0, 0.06, 0.1], [-Math.PI / 2, 0, 0]);
      pool.castShadow = false;
      pool.receiveShadow = false;
      const ring = put(new THREE.TorusGeometry(1.75, 0.022, 8, 96), glowMat, outer, [0, 0.07, 0.1], [Math.PI / 2, 0, 0]);
      ring.castShadow = false;

      /* -- vehicle mode: every panel knows which robot armour it becomes -- */
      const panels: Panel[] = [];
      const wheels: { obj: THREE.Object3D; r: number }[] = [];
      const veh = new THREE.Group();
      veh.visible = false;
      outer.add(veh);
      const vp = (obj: THREE.Object3D, target: number[]) => {
        const tv = new THREE.Vector3(target[0], target[1], target[2]);
        const mid = obj.position.clone().add(tv).multiplyScalar(0.5);
        mid.y += 2.4 + Math.random() * 1.5;
        mid.x += obj.position.x * 0.8;
        panels.push({
          obj, p0: obj.position.clone(), r0: obj.rotation.clone(), target: tv, mid,
          spin: new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6),
          delay: Math.random() * 0.45
        });
        return obj;
      };
      const vplate = (pts: number[][], depth: number, mat: THREE.Material, p: number[], r: number[], target: number[], bevel = 0.035) =>
        vp(put(plateGeo(pts, depth, bevel), mat, veh, p, r), target);
      const vbox = (w: number, h: number, d: number, mat: THREE.Material, p: number[], r: number[], target: number[]) =>
        vp(put(box(w, h, d), mat, veh, p, r), target);
      const vcyl = (rt: number, rb: number, h: number, mat: THREE.Material, p: number[], r: number[], target: number[], seg = 16) =>
        vp(put(cyl(rt, rb, h, seg), mat, veh, p, r), target);
      /* -- realistic vehicle kit: clear-coat paint, tinted glass, black trim, sculpted bodies -- */
      const carPaint = new THREE.MeshPhysicalMaterial({
        color: c.primary, metalness: 0.5, roughness: 0.26, roughnessMap: grimeTex,
        clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.6, transparent: true, opacity: 1
      });
      const carAccent = carPaint.clone();
      carAccent.color.setHex(c.secondary);
      const trim = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, metalness: 0.35, roughness: 0.5, transparent: true, opacity: 1 });
      const tint = new THREE.MeshPhysicalMaterial({
        color: 0x0b1118, metalness: 0.1, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02,
        envMapIntensity: 2.8, transparent: true, opacity: 0.72
      });
      const tyreMat = new THREE.MeshStandardMaterial({
        color: 0x111113, metalness: 0, roughness: 0.86, bumpMap: panelTex, bumpScale: 0.15,
        side: THREE.DoubleSide, transparent: true, opacity: 1
      });
      const gunmetal = new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 1, roughness: 0.3, envMapIntensity: 1.4, transparent: true, opacity: 1 });
      const rimBarrel = new THREE.MeshStandardMaterial({ color: 0x4d525a, metalness: 1, roughness: 0.45, side: THREE.DoubleSide, transparent: true, opacity: 1 });
      const caliper = new THREE.MeshStandardMaterial({ color: 0xc41c1c, metalness: 0.3, roughness: 0.45, transparent: true, opacity: 1 });
      const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 1.6, roughness: 0.3, transparent: true, opacity: 1 });
      const cabinMat = new THREE.MeshStandardMaterial({ color: 0x17191d, metalness: 0.1, roughness: 0.85, transparent: true, opacity: 1 });
      const wellMat = new THREE.MeshStandardMaterial({ color: 0x050506, metalness: 0, roughness: 1, side: THREE.DoubleSide, transparent: true, opacity: 1 });
      const vShadowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false });
      materials.push(carPaint, carAccent, trim, tint, tyreMat, gunmetal, rimBarrel, caliper, tailMat, cabinMat, wellMat, vShadowMat);
      carPaint.userData.vehEnv = 0.85;
      carAccent.userData.vehEnv = 0.85;
      tint.userData.vehEnv = 1.4;
      gunmetal.userData.vehEnv = 1.0;
      rimBarrel.userData.vehEnv = 0.8;
      emissives.push(tailMat);
      let siren: THREE.MeshStandardMaterial[] | null = null;
      const headGlow = new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(0xfff1d6).multiplyScalar(0.85), transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending });
      const tailGlow = new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(0xff2a1a).multiplyScalar(0.55), transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending });
      materials.push(headGlow, tailGlow);

      type Fn = (z: number) => number;
      // Smooth side-profile line through (z, y) control points, sampled as y = f(z).
      const prof = (pts: number[][]): Fn => {
        const sp = new THREE.SplineCurve(pts.map(([z, y]) => new THREE.Vector2(z, y))).getPoints(260);
        sp.sort((a, b) => a.x - b.x);
        return (z: number) => {
          if (z <= sp[0].x) return sp[0].y;
          const last = sp[sp.length - 1];
          if (z >= last.x) return last.y;
          let i = 1;
          while (sp[i].x < z) i++;
          const a = sp[i - 1], b = sp[i];
          return a.y + (b.y - a.y) * ((z - a.x) / Math.max(b.x - a.x, 1e-6));
        };
      };
      // Underside line with semicircular wheel-arch cut-outs: [zCentre, radius, yCentre].
      const underside = (clear: Fn, archList: number[][]): Fn => (z: number) => {
        let y = clear(z);
        archList.forEach(([zc, r, yc]) => {
          const d = z - zc;
          if (Math.abs(d) < r) y = Math.max(y, yc + Math.sqrt(r * r - d * d));
        });
        return y;
      };
      // Body section: the side profile between z0..z1 extruded across the width with rounded edges.
      const sliceGeo = (top: Fn, bot: Fn, z0: number, z1: number, width: number, bevel = 0.1, x = 0) => {
        const steps = Math.max(10, Math.ceil(Math.abs(z1 - z0) * 16));
        const s = new THREE.Shape();
        for (let i = 0; i <= steps; i++) {
          const z = z0 + ((z1 - z0) * i) / steps;
          if (i === 0) s.moveTo(z, top(z));
          else s.lineTo(z, top(z));
        }
        for (let i = steps; i >= 0; i--) {
          const z = z0 + ((z1 - z0) * i) / steps;
          s.lineTo(z, Math.min(bot(z), top(z) - 0.03));
        }
        const depth = Math.max(0.01, width - bevel * 2);
        const geo = new THREE.ExtrudeGeometry(s, {
          depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.45, bevelSegments: 6, curveSegments: 2
        });
        geo.rotateY(-Math.PI / 2);
        geo.translate(depth / 2 + x, 0, 0);
        return toCreasedNormals(geo, 0.42);
      };
      // Any vehicle geometry built in vehicle space: recentre it so it flies from where it sits.
      const vmesh = (geo: THREE.BufferGeometry, mat: THREE.Material, target: number[]) => {
        geo.computeBoundingBox();
        const ctr = geo.boundingBox!.getCenter(new THREE.Vector3());
        geo.translate(-ctr.x, -ctr.y, -ctr.z);
        return vp(put(geo, mat, veh, [ctr.x, ctr.y, ctr.z]), target);
      };
      const vslice = (top: Fn, bot: Fn, z0: number, z1: number, width: number, mat: THREE.Material, target: number[], bevel = 0.1, x = 0) =>
        vmesh(sliceGeo(top, bot, z0, z1, width, bevel, x), mat, target);
      // Straight member between two points: pillars, struts, tubes.
      const vstrut = (a: number[], b: number[], w: number, d: number, mat: THREE.Material, target: number[], round = false) => {
        const A = new THREE.Vector3(a[0], a[1], a[2]);
        const B = new THREE.Vector3(b[0], b[1], b[2]);
        const m = put(round ? cyl(w, w, A.distanceTo(B), 12) : box(w, A.distanceTo(B), d), mat, veh, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize());
        return vp(m, target);
      };
      // Soft additive halo in front of a lamp lens (flies off with its lamp when transforming).
      const vglow = (p: number[], size: number, mat: THREE.Material, target: number[], back = false) => {
        const m = put(new THREE.PlaneGeometry(size, size * 0.6), mat, veh, p, [0, back ? Math.PI : 0, 0]);
        m.castShadow = false;
        m.receiveShadow = false;
        m.renderOrder = 4;
        return vp(m, target);
      };
      const plateTex = (text: string) => canvasTexture(256, 64, (g) => {
        g.fillStyle = '#f2f4f7';
        g.fillRect(0, 0, 256, 64);
        g.strokeStyle = '#1b2230';
        g.lineWidth = 5;
        g.strokeRect(4, 4, 248, 56);
        g.fillStyle = '#121826';
        g.font = '800 38px "Oxanium", "Arial Black", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(text, 128, 34);
      }, true);
      const plateMat = (text: string) => {
        const t = plateTex(text);
        textures.push(t);
        const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 1 });
        materials.push(m);
        return m;
      };
      // Wheel: lathed tyre with rounded shoulders, open rim barrel, split spokes, hub, lug nuts,
      // brake disc and a fixed (non-spinning) calliper.
      const vwheel = (x: number, z: number, rad: number, width: number, target: number[], rim: THREE.Material = chrome, chunky = false, calliper = true) => {
        const s = Math.sign(x) || 1;
        const hw = width / 2;
        const rr = rad * (chunky ? 0.56 : 0.68);
        const w = new THREE.Group();
        w.position.set(x, rad, z);
        veh.add(w);
        const tp = [
          [rr, -hw * 0.9], [rad * 0.84, -hw], [rad * 0.96, -hw * 0.9], [rad, -hw * 0.62],
          [rad, hw * 0.62], [rad * 0.96, hw * 0.9], [rad * 0.84, hw], [rr, hw * 0.9]
        ];
        const tyre = new THREE.LatheGeometry(tp.map(([r, y]) => new THREE.Vector2(r, y)), 56);
        tyre.rotateZ(Math.PI / 2);
        put(tyre, tyreMat, w);
        const lugs = chunky ? 22 : 30;
        for (let k = 0; k < lugs; k++) {
          const a = (k / lugs) * Math.PI * 2;
          const lug = put(box(width * (chunky ? 0.92 : 0.78), chunky ? 0.07 : 0.025, chunky ? 0.14 : 0.06), tyreMat, w,
            [0, Math.cos(a) * rad, Math.sin(a) * rad], [a, 0, 0]);
          lug.castShadow = false;
        }
        const barrel = new THREE.CylinderGeometry(rr * 0.98, rr * 0.98, width * 0.84, 36, 1, true);
        barrel.rotateZ(Math.PI / 2);
        put(barrel, rimBarrel, w);
        put(new THREE.TorusGeometry(rr * 0.98, 0.03 * rad / 0.46, 8, 40), rim, w, [s * hw * 0.82, 0, 0], [0, Math.PI / 2, 0]);
        put(cyl(rr * 0.8, rr * 0.8, 0.035, 32), steel, w, [s * hw * 0.05, 0, 0], [0, 0, Math.PI / 2]);
        const spokes = 5;
        for (let k = 0; k < spokes; k++) {
          const a = (k / spokes) * Math.PI * 2;
          [-0.09, 0.09].forEach((o) => {
            const len = rr * 0.7;
            put(box(0.05, len, rad * 0.085), rim, w,
              [s * hw * 0.62, Math.cos(a + o) * (rr * 0.28 + len / 2), Math.sin(a + o) * (rr * 0.28 + len / 2)], [a + o, 0, 0]);
          });
        }
        put(cyl(rr * 0.3, rr * 0.34, 0.12, 24), rim, w, [s * hw * 0.62, 0, 0], [0, 0, Math.PI / 2]);
        put(cyl(rr * 0.13, rr * 0.13, 0.13, 20), accent, w, [s * hw * 0.68, 0, 0], [0, 0, Math.PI / 2]);
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + 0.6;
          put(cyl(0.022, 0.022, 0.14, 6), chrome, w, [s * hw * 0.68, Math.cos(a) * rr * 0.2, Math.sin(a) * rr * 0.2], [0, 0, Math.PI / 2]);
        }
        wheels.push({ obj: w, r: rad });
        vp(w, target);
        if (calliper) vbox(0.1, rr * 0.5, rr * 0.4, caliper, [x + s * hw * 0.2, rad + rr * 0.42, z - rr * 0.32], [0.5, 0, 0], target);
      };

      // Dark half-cylinder liners inside each wheel arch so the body never reads see-through.
      const wells = (width: number, list: number[][], target: number[]) => list.forEach(([zc, r, yc]) => {
        const g = new THREE.CylinderGeometry(r * 0.98, r * 0.98, width - 0.12, 24, 1, true, 0, Math.PI);
        g.rotateZ(Math.PI / 2);
        vp(put(g, wellMat, veh, [0, yc, zc]), target);
      });
      // Seats, dashboard and a right-hand-drive steering wheel, visible through the glass.
      const cabin = (floorY: number, seatZ: number, dashZ: number, seatX: number, target: number[]) => {
        [-1, 1].forEach((s) => {
          vbox(0.55, 0.32, 0.55, cabinMat, [s * seatX, floorY + 0.3, seatZ], [0, 0, 0], target);
          vbox(0.55, 0.62, 0.14, cabinMat, [s * seatX, floorY + 0.72, seatZ - 0.3], [-0.16, 0, 0], target);
          vbox(0.3, 0.18, 0.12, cabinMat, [s * seatX, floorY + 1.12, seatZ - 0.37], [-0.16, 0, 0], target);
        });
        vbox(seatX * 2 + 0.7, 0.26, 0.5, cabinMat, [0, floorY + 0.62, dashZ], [0, 0, 0], target);
        vp(put(new THREE.TorusGeometry(0.17, 0.025, 8, 28), cabinMat, veh, [-seatX, floorY + 0.78, dashZ - 0.28], [-1.05, 0, 0]), target);
      };
      // Soft contact shadow so the vehicle sits on the floor instead of floating.
      const groundShadow = (width: number, length: number) => {
        const m = put(new THREE.PlaneGeometry(width + 0.9, length + 1.1), vShadowMat, veh, [0, 0.02, 0], [-Math.PI / 2, 0, 0]);
        m.castShadow = false;
        m.receiveShadow = false;
        m.renderOrder = 3;
      };

      // Robot-space landing spots for the panels (rest pose, hero units).
      const T = {
        chest: [0, 5.45, 0.7], upperChest: [0, 5.95, 0.5], back: [0, 5.4, -0.9], pelvis: [0, 3.95, 0], pelvisBack: [0, 3.9, -0.5],
        head: [0, 6.7, 0.3], shins: [0, 1.4, 0.6], cannon: [1.95, 3.5, 0.8],
        shoulder: (s: number) => [s * 1.75, 5.95, 0.1], wing: (s: number) => [s * 1.3, 5.8, -0.9],
        thigh: (s: number) => [s * 0.55, 3.0, 0.45], knee: (s: number) => [s * 0.55, 2.35, 0.4],
        calf: (s: number) => [s * 0.9, 1.3, -0.3], shin: (s: number) => [s * 0.55, 1.4, 0.55],
        light: (s: number) => [s * 0.76, 5.06, 0.66]
      };

      if (hero.vehicle === 'car') {
        // Bumblebee: muscle coupé — long hood, fastback greenhouse, ducktail spoiler, stripes.
        const W = 2.5;
        const top = prof([[-2.98, 0.95], [-2.9, 1.08], [-2.7, 1.15], [-2.2, 1.18], [-1.6, 1.16], [-1.2, 1.12], [0.0, 1.1], [0.75, 1.09],
          [1.2, 1.07], [2.0, 1.0], [2.6, 0.9], [2.86, 0.82], [2.98, 0.7]]);
        const bot = underside((z) => (z > 2.45 ? 0.3 : z < -2.45 ? 0.32 : 0.24), [[1.74, 0.55, 0.46], [-1.74, 0.55, 0.46]]);
        vslice(top, bot, 2.57, 2.98, W, carPaint, T.shins, 0.12);
        vslice(top, bot, 0.79, 2.55, W, carPaint, T.chest, 0.12);
        SIDES.forEach((s) => vslice(top, bot, -1.12, 0.77, W / 2 - 0.01, carPaint, f.doorWings ? T.wing(s) : T.shoulder(s), 0.12, s * (W / 4 + 0.005)));
        vslice(top, bot, -2.55, -1.14, W, carPaint, T.pelvisBack, 0.12);
        vslice(top, bot, -2.98, -2.57, W, carPaint, T.calf(1), 0.12);
        const roof = prof([[-1.55, 1.12], [-1.2, 1.36], [-0.7, 1.58], [-0.2, 1.66], [0.2, 1.64], [0.55, 1.44], [0.9, 1.12]]);
        vslice(roof, () => 1.06, -1.5, 0.88, W * 0.8, tint, T.upperChest, 0.13);
        vslice((z) => roof(z) + 0.03, (z) => roof(z) - 0.05, -0.85, 0.3, W * 0.77, carPaint, T.back, 0.08);
        SIDES.forEach((s) => {
          vstrut([s * W * 0.4, 1.12, 0.86], [s * W * 0.385, 1.62, 0.26], 0.07, 0.13, carPaint, T.head);
          vstrut([s * W * 0.4, 1.13, -1.44], [s * W * 0.385, 1.6, -0.8], 0.07, 0.16, carPaint, T.head);
          vstrut([s * W * 0.405, 1.12, -0.32], [s * W * 0.39, 1.64, -0.32], 0.06, 0.09, trim, T.head);
          if (f.stripes) {
            const x = s * 0.3;
            vslice((z) => top(z) + 0.064, (z) => top(z) + 0.03, 0.82, 2.96, 0.3, carAccent, T.chest, 0.02, x);
            vslice((z) => roof(z) + 0.076, (z) => roof(z) + 0.04, -0.8, 0.26, 0.3, carAccent, T.back, 0.02, x);
            vslice((z) => top(z) + 0.064, (z) => top(z) + 0.03, -2.96, -1.5, 0.3, carAccent, T.back, 0.02, x);
          }
          // lights, mirrors, handles, skirts
          vbox(0.5, 0.11, 0.05, trim, [s * 0.84, 0.62, 2.985], [0, 0, 0], T.light(s));
          vbox(0.42, 0.055, 0.03, lampMat, [s * 0.84, 0.625, 3.0], [0, 0, 0], T.light(s));
          vglow([s * 0.84, 0.625, 3.05], 1.1, headGlow, T.light(s));
          vcyl(0.06, 0.06, 0.04, lampMat, [s * 0.95, 0.4, 2.99], [Math.PI / 2, 0, 0], T.light(s), 16);
          vbox(0.62, 0.11, 0.04, tailMat, [s * 0.74, 0.84, -2.995], [0, 0, 0], T.pelvisBack);
          vglow([s * 0.74, 0.84, -3.05], 0.8, tailGlow, T.pelvisBack, true);
          vcyl(0.065, 0.075, 0.24, chrome, [s * 0.55, 0.38, -2.98], [Math.PI / 2, 0, 0], T.calf(s), 16);
          vbox(0.16, 0.11, 0.25, carPaint, [s * (W / 2 + 0.11), 1.2, 0.6], [0, s * -0.15, 0], T.head);
          vbox(0.12, 0.04, 0.06, trim, [s * (W / 2 + 0.04), 1.16, 0.62], [0, 0, 0], T.head);
          vbox(0.02, 0.035, 0.17, chrome, [s * (W / 2 + 0.005), 1.0, -0.25], [0, 0, 0], f.doorWings ? T.wing(s) : T.shoulder(s));
          vbox(0.08, 0.09, 2.2, trim, [s * (W / 2 - 0.02), 0.3, -0.18], [0, 0, 0], T.thigh(s));
          vbox(0.06, 0.09, 0.13, trim, [s * 0.8, 1.21, -2.72], [0, 0, 0], T.back);
        });
        vbox(1.5, 0.12, 0.04, trim, [0, 0.62, 2.99], [0, 0, 0], T.shins);
        vbox(1.9, 0.09, 0.04, trim, [0, 0.42, 2.99], [0, 0, 0], T.shins);
        for (let k = 0; k < 3; k++) vbox(1.4, 0.012, 0.02, chrome, [0, 0.58 + k * 0.03, 3.01], [0, 0, 0], T.shins);
        vbox(0.42, 0.11, 0.02, plateMat('BEE · 27'), [0, 0.47, 3.01], [0, 0, 0], T.shins);
        vbox(0.42, 0.11, 0.02, plateMat('BEE · 27'), [0, 0.62, -3.0], [0, Math.PI, 0], T.calf(1));
        vbox(0.9, 0.12, 0.04, trim, [0, 0.84, -2.995], [0, 0, 0], T.pelvisBack);
        vbox(2.05, 0.035, 0.3, carPaint, [0, 1.27, -2.76], [-0.1, 0, 0], T.back);
        const hz = 1.7;
        const slope = Math.atan2(top(hz + 0.1) - top(hz - 0.1), 0.2);
        vbox(0.62, 0.07, 0.75, carPaint, [0, top(hz) + 0.08, hz], [-slope, 0, 0], T.chest);
        vbox(0.42, 0.04, 0.04, trim, [0, top(hz) + 0.1, hz + 0.38], [-slope, 0, 0], T.chest);
        SIDES.forEach((s) => {
          vwheel(s * 1.04, 1.74, 0.46, 0.42, T.shoulder(s), gunmetal);
          vwheel(s * 1.04, -1.74, 0.46, 0.44, f.wheels ? T.calf(s) : T.thigh(s), gunmetal);
        });
        wells(W, [[1.74, 0.55, 0.46], [-1.74, 0.55, 0.46]], T.pelvis);
        cabin(0.42, -0.45, 0.62, 0.5, T.back);
        groundShadow(W, 5.96);
      } else if (hero.vehicle === 'truck') {
        // Megatron: armoured assault truck — forward cab, armoured cargo module, roof cannon, three axles.
        const W = 3.0;
        const cab = prof([[0.95, 3.0], [1.5, 3.06], [2.02, 3.02], [2.45, 2.24], [2.75, 2.14], [3.3, 2.1], [3.45, 1.88]]);
        const body = prof([[-3.36, 2.68], [-3.22, 2.9], [-2.9, 2.96], [0.62, 2.96], [0.9, 2.84]]);
        const bot = underside(() => 0.96, [[2.28, 0.8, 0.66], [-0.95, 0.8, 0.66], [-2.32, 0.8, 0.66]]);
        vbox(2.7, 0.3, 6.4, trim, [0, 0.95, 0], [0, 0, 0], T.pelvis);
        vslice(cab, bot, 2.47, 3.45, W * 0.95, carPaint, T.chest, 0.16);
        SIDES.forEach((s) => vslice(cab, bot, 0.98, 2.45, W / 2 - 0.01, carPaint, T.shoulder(s), 0.16, s * (W / 4 + 0.005)));
        vslice(body, bot, -1.28, 0.9, W, carPaint, T.back, 0.18);
        vslice(body, bot, -3.36, -1.3, W, carPaint, T.pelvisBack, 0.18);
        vstrut([0, 2.27, 2.47], [0, 2.99, 2.06], W * 0.84, 0.04, tint, T.head);
        vstrut([0, 2.99, 2.04], [0, 2.99, 1.2], W * 0.86, 0.03, steel, T.head);
        vbox(3.25, 0.38, 0.32, steel, [0, 1.05, 3.55], [0, 0, 0], T.shins);
        for (let k = 0; k < 4; k++) vbox(0.07, 0.75, 0.07, chrome, [-0.9 + k * 0.6, 1.55, 3.62], [0, 0, 0], T.shins);
        vbox(2.2, 0.07, 0.07, chrome, [0, 1.95, 3.62], [0, 0, 0], T.shins);
        vbox(2.0, 0.52, 0.05, trim, [0, 1.62, 3.47], [0, 0, 0], T.chest);
        for (let k = 0; k < 5; k++) vbox(1.9, 0.035, 0.03, chrome, [0, 1.42 + k * 0.1, 3.5], [0, 0, 0], T.chest);
        vbox(1.7, 0.12, 0.2, lampMat, [0, 3.13, 1.9], [0, 0, 0], T.head);
        vbox(0.5, 0.14, 0.02, plateMat('MGT · 27'), [0, 0.98, 3.72], [0, 0, 0], T.shins);
        vcyl(0.3, 0.34, 2.8, accent, [0.6, 3.25, -0.9], [Math.PI / 2, 0, 0], T.cannon, 24);
        vcyl(0.38, 0.38, 0.3, steel, [0.6, 3.25, 0.55], [Math.PI / 2, 0, 0], T.cannon, 24);
        vcyl(0.24, 0.27, 0.1, glowMat, [0.6, 3.25, 0.72], [Math.PI / 2, 0, 0], T.cannon, 24);
        vcyl(0.62, 0.74, 0.35, steel, [0.6, 3.05, -1.7], [0, 0, 0], T.cannon, 10);
        for (let k = 0; k < 4; k++) vcyl(0.34, 0.34, 0.05, chrome, [0.6, 3.25, -1.7 + k * 0.5], [Math.PI / 2, 0, 0], T.cannon, 24);
        SIDES.forEach((s) => {
          vcyl(0.17, 0.17, 0.09, lampMat, [s * 1.12, 1.95, 3.47], [Math.PI / 2, 0, 0], T.light(s), 24);
          vglow([s * 1.12, 1.95, 3.56], 1.3, headGlow, T.light(s));
          vp(put(new THREE.TorusGeometry(0.18, 0.025, 8, 28), chrome, veh, [s * 1.12, 1.95, 3.5]), T.light(s));
          vbox(0.4, 0.16, 0.05, tailMat, [s * 1.18, 1.35, -3.38], [0, 0, 0], T.pelvisBack);
          vglow([s * 1.18, 1.35, -3.44], 0.8, tailGlow, T.pelvisBack, true);
          vbox(0.03, 0.55, 0.72, tint, [s * (W / 2 + 0.006), 2.62, 1.6], [0, 0, 0], T.head);
          vcyl(0.09, 0.09, 1.7, chrome, [s * 1.38, 3.05, 0.82], [0, 0, 0], T.shoulder(s), 16);
          vcyl(0.11, 0.09, 0.12, trim, [s * 1.38, 3.93, 0.82], [0, 0, 0], T.shoulder(s), 16);
          vcyl(0.3, 0.3, 1.05, steel, [s * 1.32, 1.2, 0.68], [Math.PI / 2, 0, 0], T.thigh(s), 24);
          for (let k = 0; k < 2; k++) vbox(0.64, 0.05, 0.05, trim, [s * 1.32, 1.2, 0.35 + k * 0.66], [0, 0, 0], T.thigh(s));
          vbox(0.08, 0.42, 0.26, trim, [s * (W / 2 + 0.32), 2.55, 2.25], [0, 0, 0], T.head);
          vstrut([s * (W / 2), 2.55, 2.3], [s * (W / 2 + 0.3), 2.55, 2.27], 0.04, 0.04, chrome, T.head, true);
          vbox(0.05, 0.18, 1.6, steel, [s * (W / 2 + 0.03), 1.3, -2.1], [0, 0, 0], T.thigh(s));
          for (let k = 0; k < 3; k++) {
            vp(put(new THREE.ConeGeometry(0.12, 0.6, 5), steel, veh, [s * (0.5 + k * 0.4), 3.25, -2.4 + k * 0.5], [0, 0, s * -0.3]), T.shoulder(s));
          }
          [2.28, -0.95, -2.32].forEach((z, k) => vwheel(s * 1.22, z, 0.66, 0.52, k === 0 ? T.shoulder(s) : k === 1 ? T.thigh(s) : T.shin(s), gunmetal, true, false));
        });
        wells(W, [[2.28, 0.8, 0.66], [-0.95, 0.8, 0.66], [-2.32, 0.8, 0.66]], T.pelvis);
        cabin(1.75, 1.45, 2.2, 0.65, T.upperChest);
        groundShadow(W, 7.0);
      } else if (hero.vehicle === 'tank') {
        // Shockwave: Cybertronian hover-tank — sloped hull, faceted turret, long gun, hover pads.
        const W = 3.6;
        const hull = prof([[-2.85, 1.05], [-2.6, 1.32], [-1.0, 1.4], [1.4, 1.4], [2.4, 1.12], [2.9, 0.9]]);
        const hullBot = prof([[-2.85, 0.8], [-2.5, 0.48], [2.2, 0.45], [2.9, 0.72]]);
        vslice(hull, hullBot, 1.43, 2.9, W, carPaint, T.chest, 0.16);
        vslice(hull, hullBot, -2.85, 1.41, W, carPaint, T.pelvis, 0.16);
        const tShape = outline([[-1.0, -1.25], [1.0, -1.25], [1.25, 0.05], [0.75, 1.05], [-0.75, 1.05], [-1.25, 0.05]]);
        const turret = new THREE.ExtrudeGeometry(tShape, { depth: 0.6, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.08, bevelSegments: 4, curveSegments: 1 });
        turret.rotateX(Math.PI / 2);
        turret.translate(0, 1.42 + 0.7, -0.3);
        vmesh(toCreasedNormals(turret, 0.5), carPaint, T.back);
        vcyl(0.34, 0.36, 0.1, steel, [0.45, 2.24, -0.75], [0, 0, 0], T.back, 24);
        vbox(0.2, 0.14, 0.14, tint, [-0.5, 2.24, 0.35], [0, 0, 0], T.head);
        vbox(0.9, 0.5, 0.38, steel, [0, 1.85, 0.85], [0, 0, 0], T.cannon);
        vcyl(0.15, 0.19, 3.4, carAccent, [0, 1.85, 2.55], [Math.PI / 2, 0, 0], T.cannon, 24);
        vcyl(0.25, 0.25, 0.55, steel, [0, 1.85, 2.6], [Math.PI / 2, 0, 0], T.cannon, 24);
        vbox(0.44, 0.3, 0.42, steel, [0, 1.85, 4.3], [0, 0, 0], T.cannon);
        vcyl(0.13, 0.13, 0.06, glowMat, [0, 1.85, 4.53], [Math.PI / 2, 0, 0], T.cannon, 24);
        vcyl(0.22, 0.22, 0.12, eyeMat, [0, 2.0, 0.78], [Math.PI / 2, 0, 0], T.head, 28);
        vp(put(new THREE.TorusGeometry(0.24, 0.035, 8, 32), chrome, veh, [0, 2.0, 0.84]), T.head);
        for (let k = 0; k < 6; k++) vbox(1.7, 0.035, 0.11, trim, [0, 1.42, -2.35 + k * 0.2], [0, 0, 0], T.pelvis);
        SIDES.forEach((s) => {
          vslice(() => 1.18, () => 0.36, -2.7, 2.65, 0.22, carAccent, T.shin(s), 0.05, s * 1.93);
          for (let k = 0; k < 4; k++) vbox(0.03, 0.42, 1.0, steel, [s * 2.06, 0.78, -1.95 + k * 1.3], [0, 0, 0], T.shin(s));
          [1.8, -1.8].forEach((z) => {
            vcyl(0.5, 0.6, 0.18, trim, [s * 1.25, 0.42, z], [0, 0, 0], T.knee(s), 28);
            vcyl(0.42, 0.42, 0.04, glowMat, [s * 1.25, 0.32, z], [0, 0, 0], T.knee(s), 28);
          });
          vstrut([s * 0.8, 2.1, -1.2], [s * 0.86, 3.4, -1.36], 0.022, 0.022, chrome, T.head, true);
          vbox(0.3, 0.1, 0.05, lampMat, [s * 1.2, 1.06, 2.78], [0, 0, 0], T.light(s));
          vglow([s * 1.2, 1.06, 2.84], 0.9, headGlow, T.light(s));
          vbox(0.32, 0.1, 0.05, tailMat, [s * 1.2, 1.05, -2.87], [0, 0, 0], T.pelvis);
        });
        groundShadow(W, 5.8);
      } else {
        // Ratchet: modern box-body ambulance — van cab, patient module, Battenburg livery, Star of Life,
        // multi-segment light bar, compartment doors, chevroned rear doors and dual rear wheels.
        const red = new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff2020, emissiveIntensity: 3, transparent: true, opacity: 1 });
        const blue = new THREE.MeshStandardMaterial({ color: 0x2b6cff, emissive: 0x2b6cff, emissiveIntensity: 3, transparent: true, opacity: 1 });
        const amber = new THREE.MeshStandardMaterial({ color: 0xffa21a, emissive: 0xffa21a, emissiveIntensity: 1.5, roughness: 0.3, transparent: true, opacity: 1 });
        materials.push(red, blue, amber);
        emissives.push(amber);
        siren = [red, blue];
        carPaint.color.setHex(0xf2f4f7);
        const W = 2.85;
        const cab = prof([[1.1, 2.66], [1.6, 2.64], [2.0, 2.46], [2.45, 1.8], [2.75, 1.62], [3.15, 1.46], [3.3, 1.18]]);
        const mod = prof([[-3.3, 2.82], [-3.2, 2.98], [-3.0, 3.05], [0.95, 3.05], [1.12, 2.94]]);
        const bot = underside((z) => (z > 2.6 || z < -2.7 ? 0.5 : 0.42), [[2.05, 0.6, 0.5], [-2.0, 0.6, 0.5]]);
        vslice(cab, bot, 2.42, 3.3, W * 0.96, carPaint, T.chest, 0.14);
        SIDES.forEach((s) => vslice(cab, bot, 1.12, 2.4, W / 2 - 0.01, carPaint, T.shoulder(s), 0.14, s * (W / 4 + 0.005)));
        vslice(mod, bot, -1.1, 1.1, W, carPaint, T.back, 0.2);
        vslice(mod, bot, -3.3, -1.12, W, carPaint, T.pelvisBack, 0.2);
        vstrut([0, 1.84, 2.43], [0, 2.6, 1.99], W * 0.86, 0.04, tint, T.head);

        const decal = (tex: THREE.Texture) => {
          textures.push(tex);
          const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
          materials.push(m);
          return m;
        };
        const sideLivery = decal(canvasTexture(1024, 512, (g) => {
          g.clearRect(0, 0, 1024, 512);
          g.fillStyle = '#c8102e';
          g.fillRect(0, 326, 1024, 10);
          for (let col = 0; col < 32; col++) {
            for (let row = 0; row < 2; row++) {
              g.fillStyle = (col + row) % 2 === 0 ? '#c8102e' : '#ffffff';
              g.fillRect(col * 32, 340 + row * 32, 32, 32);
            }
          }
          g.fillStyle = '#c8102e';
          g.fillRect(0, 408, 1024, 10);
          // Star of Life: three crossed bars with a white rod of Asclepius
          g.save();
          g.translate(512, 150);
          g.fillStyle = '#ffffff';
          for (let k = 0; k < 3; k++) {
            g.save();
            g.rotate((k * Math.PI) / 3);
            g.fillRect(-36, -104, 72, 208);
            g.restore();
          }
          g.fillStyle = '#1f5fbf';
          for (let k = 0; k < 3; k++) {
            g.save();
            g.rotate((k * Math.PI) / 3);
            g.fillRect(-28, -96, 56, 192);
            g.restore();
          }
          g.fillStyle = '#ffffff';
          g.fillRect(-5, -70, 10, 140);
          g.strokeStyle = '#ffffff';
          g.lineWidth = 6;
          g.beginPath();
          g.moveTo(-14, 52);
          g.bezierCurveTo(20, 34, -20, 14, 14, -6);
          g.bezierCurveTo(30, -18, -18, -36, 4, -56);
          g.stroke();
          g.restore();
          g.fillStyle = '#c8102e';
          g.font = '900 72px "Oxanium", "Arial Black", sans-serif';
          g.textAlign = 'center';
          g.fillText('AMBULANCE', 512, 312);
          g.fillStyle = '#3a4250';
          g.font = '700 26px "Oxanium", "Arial Black", sans-serif';
          g.fillText('RATCHET  ·  EMERGENCY RESCUE  ·  OPTIMUS 27', 512, 470);
        }, true));
        const frontWord = decal(canvasTexture(512, 80, (g) => {
          g.clearRect(0, 0, 512, 80);
          g.save();
          g.scale(-1, 1);
          g.fillStyle = '#c8102e';
          g.font = '900 60px "Oxanium", "Arial Black", sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText('AMBULANCE', -256, 42);
          g.restore();
        }, true));
        const rearLivery = decal(canvasTexture(512, 456, (g) => {
          g.clearRect(0, 0, 512, 456);
          g.fillStyle = '#c8102e';
          g.font = '900 52px "Oxanium", "Arial Black", sans-serif';
          g.textAlign = 'center';
          g.fillText('AMBULANCE', 256, 232);
          g.save();
          g.beginPath();
          g.rect(0, 262, 512, 178);
          g.clip();
          for (let k = -12; k < 20; k++) {
            g.fillStyle = k % 2 === 0 ? '#d81f26' : '#ffd21a';
            g.beginPath();
            const x = k * 40;
            g.moveTo(x, 440);
            g.lineTo(x + 40, 440);
            g.lineTo(x + 40 + 178, 262);
            g.lineTo(x + 178, 262);
            g.closePath();
            g.fill();
          }
          g.restore();
        }, true));
        SIDES.forEach((s) => {
          const side = put(new THREE.PlaneGeometry(4.2, 2.1), sideLivery, veh, [s * (W / 2 + 0.012), 1.95, -1.1], [0, s * Math.PI / 2, 0]);
          side.castShadow = false;
          vp(side, T.chest);
        });
        const fw = put(new THREE.PlaneGeometry(2.3, 0.36), frontWord, veh, [0, 2.92, 1.225]);
        fw.castShadow = false;
        vp(fw, T.upperChest);
        const rw = put(new THREE.PlaneGeometry(2.6, 2.3), rearLivery, veh, [0, 1.85, -3.405], [0, Math.PI, 0]);
        rw.castShadow = false;
        vp(rw, T.pelvisBack);

        // cab roof light bar: alternating red / white / blue segments on a black base
        vbox(1.72, 0.1, 0.34, trim, [0, 2.78, 1.72], [0, 0, 0], T.head);
        [red, lampMat, red, blue, lampMat, blue].forEach((m, k) => vbox(0.25, 0.12, 0.28, m, [-0.65 + k * 0.26, 2.89, 1.72], [0, 0, 0], k < 3 ? T.shoulder(-1) : T.shoulder(1)));
        vbox(0.9, 0.22, 0.85, steel, [0, 3.26, -1.5], [0, 0, 0], T.back);
        for (let k = 0; k < 4; k++) vbox(0.8, 0.02, 0.05, trim, [0, 3.38, -1.8 + k * 0.2], [0, 0, 0], T.back);

        // front end: black bumper, grille + badge, headlight clusters, fogs, siren speaker, wipers
        vbox(3.0, 0.32, 0.32, trim, [0, 0.62, 3.42], [0, 0, 0], T.shins);
        vbox(1.3, 0.32, 0.05, trim, [0, 1.02, 3.37], [0, 0, 0], T.shins);
        for (let k = 0; k < 3; k++) vbox(1.2, 0.025, 0.03, chrome, [0, 0.93 + k * 0.09, 3.4], [0, 0, 0], T.shins);
        vcyl(0.075, 0.075, 0.03, chrome, [0, 1.02, 3.41], [Math.PI / 2, 0, 0], T.shins, 20);
        vbox(0.5, 0.14, 0.02, plateMat('RCH · 27'), [0, 0.62, 3.59], [0, 0, 0], T.shins);
        vbox(0.3, 0.18, 0.08, steel, [-0.62, 0.66, 3.6], [0, 0, 0], T.shins);
        for (let k = 0; k < 4; k++) vbox(0.26, 0.012, 0.02, trim, [-0.62, 0.6 + k * 0.04, 3.645], [0, 0, 0], T.shins);
        SIDES.forEach((s) => {
          vbox(0.55, 0.2, 0.05, trim, [s * 0.98, 1.05, 3.37], [0, 0, 0], T.light(s));
          vbox(0.2, 0.12, 0.03, lampMat, [s * 1.1, 1.06, 3.395], [0, 0, 0], T.light(s));
          vbox(0.14, 0.12, 0.03, lampMat, [s * 0.86, 1.06, 3.395], [0, 0, 0], T.light(s));
          vbox(0.48, 0.025, 0.02, lampMat, [s * 0.98, 0.965, 3.4], [0, 0, 0], T.light(s));
          vglow([s * 0.98, 1.05, 3.43], 1.1, headGlow, T.light(s));
          vcyl(0.07, 0.07, 0.03, lampMat, [s * 1.12, 0.66, 3.59], [Math.PI / 2, 0, 0], T.light(s), 16);
          vbox(0.62, 0.02, 0.03, trim, [s * 0.38, 1.92, 2.4], [-0.96, 0, s * 0.22], T.head);
          vstrut([s * W * 0.44, 1.82, 2.45], [s * W * 0.44, 2.6, 2.0], 0.08, 0.1, trim, T.head);
        });

        // sides: cab doors, windows, mirrors, steps; module compartment doors, window, scene lights
        const doorFrame = (s: number, z0: number, z1: number, y0: number, y1: number, target: number[]) => {
          const x = s * (W / 2 + 0.016);
          vbox(0.012, 0.025, z1 - z0, trim, [x, y1, (z0 + z1) / 2], [0, 0, 0], target);
          vbox(0.012, 0.025, z1 - z0, trim, [x, y0, (z0 + z1) / 2], [0, 0, 0], target);
          vbox(0.012, y1 - y0, 0.025, trim, [x, (y0 + y1) / 2, z0], [0, 0, 0], target);
          vbox(0.012, y1 - y0, 0.025, trim, [x, (y0 + y1) / 2, z1], [0, 0, 0], target);
          vbox(0.025, 0.05, 0.18, chrome, [x + s * 0.01, (y0 + y1) / 2, z1 - 0.18], [0, 0, 0], target);
        };
        SIDES.forEach((s) => {
          vbox(0.03, 0.58, 0.78, tint, [s * (W / 2 + 0.006), 2.16, 1.66], [0, 0, 0], T.head);
          vbox(0.012, 1.45, 0.025, trim, [s * (W / 2 + 0.008), 1.72, 2.2], [0, 0, 0], T.shoulder(s));
          vbox(0.012, 1.45, 0.025, trim, [s * (W / 2 + 0.008), 1.72, 1.2], [0, 0, 0], T.shoulder(s));
          vbox(0.02, 0.04, 0.16, chrome, [s * (W / 2 + 0.008), 1.55, 1.45], [0, 0, 0], T.shoulder(s));
          vbox(0.26, 0.06, 0.7, trim, [s * (W / 2 - 0.05), 0.5, 1.65], [0, 0, 0], T.shoulder(s));
          vbox(0.07, 0.42, 0.26, trim, [s * (W / 2 + 0.26), 2.05, 2.15], [0, 0, 0], T.head);
          vbox(0.012, 0.34, 0.2, tint, [s * (W / 2 + 0.3), 2.05, 2.15], [0, 0, 0], T.head);
          vstrut([s * (W / 2), 2.05, 2.2], [s * (W / 2 + 0.23), 2.05, 2.17], 0.035, 0.035, chrome, T.head, true);
          doorFrame(s, -1.25, -0.2, 1.15, 2.85, T.back);
          doorFrame(s, 0.05, 0.95, 1.15, 2.85, T.back);
          vbox(0.02, 0.42, 0.55, tint, [s * (W / 2 + 0.02), 2.45, 0.5], [0, 0, 0], T.back);
          vbox(0.035, 0.12, 0.36, lampMat, [s * (W / 2 + 0.02), 2.98, -2.7], [0, 0, 0], T.pelvisBack);
          vbox(0.035, 0.12, 0.36, lampMat, [s * (W / 2 + 0.02), 2.98, 0.7], [0, 0, 0], T.back);
          vstrut([s * (W / 2 + 0.04), 2.7, -3.0], [s * (W / 2 + 0.04), 2.7, -1.6], 0.022, 0.022, chrome, T.pelvisBack, true);
          vbox(0.06, 0.12, 2.6, trim, [s * (W / 2 - 0.01), 0.55, -0.6], [0, 0, 0], T.thigh(s));
          vbox(0.2, 0.14, 0.2, s < 0 ? red : blue, [s * 1.28, 3.1, 1.12], [0, 0, 0], T.back);
          vbox(0.2, 0.14, 0.2, s < 0 ? red : blue, [s * 1.28, 3.1, -3.22], [0, 0, 0], T.pelvisBack);
          vbox(0.4, 0.45, 0.03, trim, [s * 1.0, 0.55, -2.75], [0, 0, 0], T.calf(s));
          vwheel(s * 1.2, 2.05, 0.5, 0.44, T.shoulder(s), chrome);
          vwheel(s * 1.2, -2.0, 0.5, 0.46, T.calf(s), chrome);
          vwheel(s * 0.74, -2.0, 0.5, 0.4, T.calf(s), chrome, false, false);
        });
        wells(W, [[2.05, 0.6, 0.5], [-2.0, 0.6, 0.5]], T.pelvis);
        cabin(0.75, 1.5, 2.22, 0.6, T.upperChest);
        groundShadow(W, 6.7);

        // rear: doors with seam, windows and handles, vertical light clusters, step bumper
        vbox(0.03, 2.1, 0.02, trim, [0, 1.85, -3.415], [0, 0, 0], T.pelvisBack);
        vbox(2.9, 0.18, 0.45, steel, [0, 0.62, -3.58], [0, 0, 0], T.pelvisBack);
        for (let k = 0; k < 6; k++) vbox(2.7, 0.012, 0.03, trim, [0, 0.715, -3.4 - k * 0.07], [0, 0, 0], T.pelvisBack);
        vcyl(0.06, 0.07, 0.3, chrome, [0.9, 0.38, -3.3], [Math.PI / 2, 0, 0], T.pelvisBack, 14);
        SIDES.forEach((s) => {
          vbox(0.45, 0.42, 0.03, tint, [s * 0.68, 2.35, -3.415], [0, 0, 0], T.pelvisBack);
          vbox(0.04, 0.18, 0.03, chrome, [s * 0.15, 1.6, -3.43], [0, 0, 0], T.pelvisBack);
          vbox(0.24, 0.22, 0.05, tailMat, [s * 1.22, 1.25, -3.42], [0, 0, 0], T.pelvisBack);
          vbox(0.24, 0.18, 0.05, amber, [s * 1.22, 1.02, -3.42], [0, 0, 0], T.pelvisBack);
          vbox(0.24, 0.14, 0.05, lampMat, [s * 1.22, 0.85, -3.42], [0, 0, 0], T.pelvisBack);
          vglow([s * 1.22, 1.2, -3.46], 0.9, tailGlow, T.pelvisBack, true);
          vbox(0.22, 0.12, 0.05, s < 0 ? red : blue, [s * 0.95, 3.07, -3.42], [0, 0, 0], T.pelvisBack);
        });
      }

      // Swap in a real vehicle model when one exists: normalise its size and heading, then every
      // mesh in it becomes a panel that flies onto the matching robot armour when transforming.
      const real = VEHICLE_MODELS[hero.key];
      if (real) {
        gltfLoader.load(real.src, (gltf) => {
          if (envDisposed) return;
          const wrap = new THREE.Group();
          wrap.add(gltf.scene);
          let box = new THREE.Box3().setFromObject(wrap);
          const raw = box.getSize(new THREE.Vector3());
          wrap.rotation.y = (raw.x > raw.z ? Math.PI / 2 : 0) + (real.yaw ?? 0);
          wrap.updateMatrixWorld(true);
          box = new THREE.Box3().setFromObject(wrap);
          wrap.scale.setScalar(real.length / Math.max(box.getSize(new THREE.Vector3()).z, 1e-3));
          wrap.updateMatrixWorld(true);
          box = new THREE.Box3().setFromObject(wrap);
          const ctr = box.getCenter(new THREE.Vector3());
          wrap.position.set(-ctr.x, -box.min.y, -ctr.z);
          const height = box.max.y - box.min.y;

          veh.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
          veh.clear();
          panels.length = 0;
          wheels.length = 0;
          veh.add(wrap);
          veh.updateMatrixWorld(true);
          const meshes: THREE.Mesh[] = [];
          wrap.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
          const half = real.length / 2;
          meshes.forEach((m) => {
            veh.attach(m);
            // Re-centre each part on its own geometry so it flies and shrinks about itself.
            m.geometry = m.geometry.clone();
            m.geometry.computeBoundingBox();
            const local = m.geometry.boundingBox!.getCenter(new THREE.Vector3());
            m.geometry.translate(-local.x, -local.y, -local.z);
            m.position.copy(local.applyMatrix4(m.matrix));
            m.castShadow = true;
            m.receiveShadow = true;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => {
              if (materials.includes(mat)) return;
              mat.transparent = true;
              mat.userData.base = mat.opacity;
              materials.push(mat);
            });
            const p = m.position;
            const side = p.x >= 0 ? 1 : -1;
            const target = p.z > half * 0.45 ? (p.y < height * 0.4 ? T.shins : T.chest)
              : p.z < -half * 0.45 ? (p.y < height * 0.4 ? T.calf(side) : T.pelvisBack)
              : p.y > height * 0.62 ? (Math.abs(p.x) < 0.4 ? T.upperChest : T.head)
              : Math.abs(p.x) > 0.5 ? (f.doorWings ? T.wing(side) : T.shoulder(side)) : T.back;
            vp(m, target);
          });
          wrap.removeFromParent();
        }, undefined, () => { /* no model file yet: keep the code-built vehicle */ });
      }

      // Fewer draw calls: inside the robot rig, every leaf part that never moves on its own is baked
      // into one mesh per parent joint and material (a robot drops from ~100+ draws to a few dozen).
      // Joints, the head and anything animated individually keep their own objects, so poses,
      // folding and fades work exactly as before.
      const keep = new Set<THREE.Object3D>([
        head, ...foldJoints.map((j) => j.obj), ...actShoulders.map((a) => a.obj), ...actElbows.map((a) => a.obj),
        ...(actCannon ? [actCannon.obj] : [])
      ]);
      // Low tier goes further: the painted surfaces (main colour + accent) share one material and the
      // metal ones (steel, frame, chrome) another, each part's colour baked into its vertices — so a
      // joint needs two or three draws instead of five or six.
      const litePaint = lite ? new THREE.MeshStandardMaterial({
        // (less metallic than the full-quality paint: with no environment map and fewer lights, strong
        // metal reads as near-black, so the colour comes through diffuse light instead)
        color: 0xffffff, vertexColors: true, map: dirtTex, metalness: Math.min(paintMetal, 0.35), roughness: 0.5, roughnessMap: grimeTex, opacity: 1
      }) : null;
      const liteMetal = lite ? new THREE.MeshStandardMaterial({
        color: 0xffffff, vertexColors: true, map: dirtTex, metalness: 0.5, roughness: 0.6, roughnessMap: grimeTex, opacity: 1
      }) : null;
      const shared = new Map<THREE.Material, THREE.MeshStandardMaterial>();
      if (litePaint && liteMetal) {
        [paint, accent].forEach((m) => shared.set(m, litePaint));
        [steel, frame, chrome].forEach((m) => shared.set(m, liteMetal));
        materials.push(litePaint, liteMetal);
      }
      const buckets = new Map<THREE.Object3D, Map<THREE.Material, THREE.Mesh[]>>();
      rig.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || keep.has(m) || m.children.length || !m.parent || Array.isArray(m.material)) return;
        const g = m.geometry;
        if (!g.attributes.position || !g.attributes.normal || !g.attributes.uv || g.morphAttributes.position) return;
        let byMat = buckets.get(m.parent);
        if (!byMat) buckets.set(m.parent, (byMat = new Map()));
        const target = shared.get(m.material as THREE.Material) ?? (m.material as THREE.Material);
        const list = byMat.get(target) ?? [];
        list.push(m);
        byMat.set(target, list);
      });
      buckets.forEach((byMat, parent) => byMat.forEach((list, mat) => {
        const baked = !!(mat as THREE.MeshStandardMaterial).vertexColors;
        if (list.length < 2 && !baked) return;
        const geos = list.map((m) => {
          m.updateMatrix();
          const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
          Object.keys(g.attributes).forEach((k) => { if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k); });
          g.clearGroups();
          g.applyMatrix4(m.matrix);
          if (baked) {
            const c = ((m.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1));
            const n = g.attributes.position.count;
            const col = new Float32Array(n * 3);
            for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
            g.setAttribute('color', new THREE.BufferAttribute(col, 3));
          }
          return g;
        });
        const merged = mergeGeometries(geos);
        geos.forEach((g) => g.dispose());
        if (!merged) return;
        const mm = new THREE.Mesh(merged, mat);
        mm.castShadow = list.some((m) => m.castShadow);
        mm.receiveShadow = list.some((m) => m.receiveShadow);
        mm.renderOrder = list[0].renderOrder;
        list.forEach((m) => parent.remove(m));
        parent.add(mm);
      }));
      // Robot surfaces are opaque except while fading (see the render loop): opaque objects skip
      // back-to-front sorting and blending, and the GPU can reject hidden pixels early.
      [paint, accent, steel, frame, chrome, rubber, eyeMat, glowMat, lampMat, ...(litePaint && liteMetal ? [litePaint, liteMetal] : [])].forEach((m) => {
        m.userData.solid = true;
        m.transparent = false;
      });

      outer.scale.setScalar(hero.layout.scale * 0.8);
      const baseY = GROUND_Y + (hero.layout.y || 0);
      outer.position.set(hero.layout.x, baseY, hero.layout.z);
      outer.userData.heroKey = hero.key;
      materials.forEach((m) => { m.userData.base = m.opacity; });
      emissives.forEach((m) => { m.userData.emi = m.emissiveIntensity; });
      return {
        group: outer, rig, veh, panels, wheels, foldJoints, headRestY: head.position.y, siren, vehicle: hero.vehicle,
        vehMats: [carPaint, carAccent, tint, gunmetal, rimBarrel],
        materials, emissives, ring, introStart: -1, introFrom: -34, introTo: 0, introCam: true, stageHidden: false, wasStaged: false, locked: false, head, phase: Math.random() * Math.PI * 2, baseY,
        act: { shoulders: actShoulders, elbows: actElbows, cannon: actCannon, rigRestY: rig.position.y, headYaw: 0, headPitch: 0 }
      };
    };

    HEROES.forEach((hero) => {
      const rec = buildHero(hero);
      records[hero.key] = rec;
      scene.add(rec.group);
    });

    /* ---------- drifting embers & dust ---------- */
    const EMBERS = lite ? 120 : lowPower ? 260 : 520;
    const eGeo = new THREE.BufferGeometry();
    const ePos = new Float32Array(EMBERS * 3);
    const eCol = new Float32Array(EMBERS * 3);
    const eVel = new Float32Array(EMBERS);
    const warmC = new THREE.Color(0xffa24a);
    const coolC = new THREE.Color(0x8fd8ff);
    for (let i = 0; i < EMBERS; i++) {
      ePos[i * 3] = (Math.random() - 0.5) * 44;
      ePos[i * 3 + 1] = GROUND_Y + Math.random() * 16;
      ePos[i * 3 + 2] = -24 + Math.random() * 30;
      eVel[i] = 0.25 + Math.random() * 0.9;
      const col = Math.random() < 0.7 ? warmC : coolC;
      const k = 0.6 + Math.random() * 0.6;
      eCol[i * 3] = col.r * k;
      eCol[i * 3 + 1] = col.g * k;
      eCol[i * 3 + 2] = col.b * k;
    }
    eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3));
    eGeo.setAttribute('color', new THREE.BufferAttribute(eCol, 3));
    const eMat = new THREE.PointsMaterial({
      size: 0.14, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    scene.add(new THREE.Points(eGeo, eMat));

    /* ---------- transformation FX (first visit to each hero) ---------- */
    const flash = new THREE.PointLight(0xffffff, 0, 28, 2);
    scene.add(flash);
    const SPARKS = 200;
    const sGeo = new THREE.BufferGeometry();
    const sPos = new Float32Array(SPARKS * 3);
    const sVel = new Float32Array(SPARKS * 3);
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    const sMat = new THREE.PointsMaterial({
      size: 0.16, map: glowTex, color: 0xffe0b0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
    });
    const sparks = new THREE.Points(sGeo, sMat);
    sparks.frustumCulled = false;
    scene.add(sparks);
    let sparkT = -1;
    let shakeT = -1;
    const burst = (center: THREE.Vector3, color: number) => {
      for (let i = 0; i < SPARKS; i++) {
        sPos[i * 3] = center.x;
        sPos[i * 3 + 1] = center.y;
        sPos[i * 3 + 2] = center.z;
        const v = new THREE.Vector3().randomDirection().multiplyScalar(3 + Math.random() * 7);
        sVel[i * 3] = v.x;
        sVel[i * 3 + 1] = Math.abs(v.y) * 0.8 + 1.5;
        sVel[i * 3 + 2] = v.z;
      }
      sGeo.attributes.position.needsUpdate = true;
      sMat.color.set(color).lerp(new THREE.Color(0xffffff), 0.45);
      sMat.opacity = 1;
      sparkT = 0;
      flash.position.copy(center);
      flash.color.set(color);
      flash.intensity = 900;
      shakeT = 0;
    };
    const easeOutBack = (p: number) => {
      const c1 = 1.70158, c3 = c1 + 1;
      return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
    };
    const easeIO = (n: number, a: number, b: number) => {
      const x = THREE.MathUtils.clamp((n - a) / (b - a), 0, 1);
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    };
    // Intro timeline (seconds) — the sound cues in CinematicAudio.playVehicleIntro match these.
    const DRIVE = 1.7;          // vehicle drives in and skids to a stop
    const TF_START = 2.0;       // armour starts peeling off
    const TF = 1.5;             // robot unfolds and stands
    const INTRO_LOCK = 3.5;     // lock-in impact
    const INTRO_END = 4.2;
    const DRIVE_FROM = -34;
    let lastIntroId = 0;
    let lastStageIntro = 0;
    let introRec: HeroRec | null = null;

    // n = 0: robot folded prone inside the vehicle; n = 1: standing in its rest pose.
    const applyUnfold = (rec: HeroRec, n: number) => {
      rec.rig.rotation.x = (Math.PI / 2) * (1 - easeIO(n, 0.1, 0.7));
      rec.rig.position.y = 1.0 + 2.9 * easeIO(n, 0.1, 0.75);
      rec.rig.scale.setScalar(0.72 + 0.28 * easeIO(n, 0.2, 0.85));
      rec.foldJoints.forEach((j) => {
        const k = easeIO(n, j.from, j.to);
        j.obj.rotation.set(
          j.fold.x + (j.rest.x - j.fold.x) * k,
          j.fold.y + (j.rest.y - j.fold.y) * k,
          j.fold.z + (j.rest.z - j.fold.z) * k
        );
      });
      const hk = n < 0.7 ? 0 : easeOutBack(THREE.MathUtils.clamp((n - 0.7) / 0.3, 0, 1));
      rec.head.position.y = rec.headRestY - 0.6 * (1 - hk);
      rec.head.scale.setScalar(Math.max(0.001, 0.35 + 0.65 * hk));
    };

    // Per-event idle behaviour so the robots act, not just stand.
    //  bumblebee = hackathon: fast, restless, "coding/hammering" hands.
    //  megatron  = presentation arena / warlord: slowly raises and aims his cannon.
    //  shockwave = workshop / logician: head scans the room, one arm lectures/points.
    //  ratchet   = non-technical fun events / medic: friendly wave and nod.
    const shoulderL = (rec: HeroRec) => rec.act.shoulders.find((j) => j.s === -1);
    const shoulderR = (rec: HeroRec) => rec.act.shoulders.find((j) => j.s === 1);
    const elbowL = (rec: HeroRec) => rec.act.elbows.find((j) => j.s === -1);
    const elbowR = (rec: HeroRec) => rec.act.elbows.find((j) => j.s === 1);
    const setJoint = (j: { obj: THREE.Object3D; rest: THREE.Euler } | undefined, dx: number, dy: number, dz: number) => {
      if (!j) return;
      j.obj.rotation.set(j.rest.x + dx, j.rest.y + dy, j.rest.z + dz);
    };
    const resetAction = (rec: HeroRec) => {
      rec.act.headYaw = 0;
      rec.act.headPitch = 0;
    };
    const applyAction = (rec: HeroRec, hero: Hero, t: number, focused: boolean) => {
      const amp = focused ? 1 : 0.62;   // roster heroes idle more calmly than the inspected one
      let bob = 0, swayZ = 0, leanX = 0;
      const sL = shoulderL(rec), sR = shoulderR(rec), eL = elbowL(rec), eR = elbowR(rec);
      switch (hero.key) {
        case 'bumblebee': {
          // Builder at the ready: stands planted (no bounce or sway), hands working a keyboard and the
          // head turning — the same calm idle as the other leaders.
          const f = t * 2.2;
          const type = (ph: number) => -(0.12 + 0.2 * (0.5 + 0.5 * Math.sin(f + ph))) * amp;
          setJoint(sR, Math.sin(f + 0) * 0.05 * amp, 0, 0);
          setJoint(sL, Math.sin(f + Math.PI) * 0.05 * amp, 0, 0);
          setJoint(eR, type(0), 0, 0);
          setJoint(eL, type(Math.PI), 0, 0);
          rec.act.headPitch = 0.05 + Math.sin(f * 0.5) * 0.04 * amp;
          rec.act.headYaw = Math.sin(f * 0.3) * 0.22 * amp;
          break;
        }
        case 'megatron': {
          // Warlord commanding the arena: leans in and slowly raises his cannon to aim.
          const f = t * 0.7;
          leanX = (0.05 + 0.03 * Math.sin(f)) * amp;
          swayZ = Math.sin(f * 0.6) * 0.04 * amp;
          bob = Math.sin(f) * 0.04 * amp;
          const aim = 0.5 + 0.5 * Math.sin(f);           // 0 = arm down, 1 = cannon levelled
          setJoint(sR, -1.05 * aim * amp, 0, 0.2 * aim * amp);
          setJoint(eR, 0.35 * aim * amp, 0, 0);
          setJoint(sL, Math.sin(f * 0.5) * 0.06 * amp, 0, 0);
          if (rec.act.cannon) setJoint(rec.act.cannon, Math.sin(t * 6) * 0.015 * aim, 0, 0);  // barrel hums
          rec.act.headYaw = Math.sin(f * 0.5) * 0.18 * amp;
          rec.act.headPitch = -0.05 * amp;
          break;
        }
        case 'shockwave': {
          // Cold logician running a lab: head sweeps a scan, one arm lectures/points.
          const f = t * 0.9;
          bob = Math.sin(f * 1.4) * 0.03 * amp;
          const point = 0.5 + 0.5 * Math.sin(f * 0.7);   // raises the pointing arm and holds
          setJoint(sL, -0.95 * point * amp, 0, -0.15 * point * amp);
          setJoint(eL, (-0.4 + 0.3 * Math.sin(f * 2)) * point * amp, 0, 0);
          setJoint(sR, Math.sin(f) * 0.04 * amp, 0, 0);
          rec.act.headYaw = Math.sin(f * 0.8) * 0.55 * amp;   // steady scan
          rec.act.headPitch = Math.sin(f * 1.6) * 0.05 * amp;
          break;
        }
        case 'ratchet': {
          // Friendly medic welcoming the fun events: waves and nods.
          const f = t * 1.8;
          bob = Math.sin(f) * 0.06 * amp;
          swayZ = Math.sin(f * 0.5) * 0.04 * amp;
          setJoint(sR, -1.15 * amp, 0, (0.25 + Math.sin(f * 2.6) * 0.05) * amp);  // arm up
          setJoint(eR, 0, 0, Math.sin(f * 2.6) * 0.5 * amp);                       // hand waves
          setJoint(sL, Math.sin(f * 0.7) * 0.05 * amp, 0, 0);
          rec.act.headPitch = 0.04 + Math.sin(f * 0.9) * 0.06 * amp;               // nodding
          rec.act.headYaw = Math.sin(f * 0.4) * 0.1 * amp;
          break;
        }
      }
      rec.rig.position.y = rec.act.rigRestY + bob;
      rec.rig.rotation.z = swayZ;
      rec.rig.rotation.x = leanX;
    };

    // Headlight beam that sweeps the wet floor while a vehicle drives in.
    const headBeam = new THREE.SpotLight(0xfff1d6, 0, 40, 0.45, 0.6, 1.4);
    scene.add(headBeam, headBeam.target);

    // Tyre smoke / hover dust.
    const SMOKE = 120;
    const smGeo = new THREE.BufferGeometry();
    const smPos = new Float32Array(SMOKE * 3);
    const smCol = new Float32Array(SMOKE * 3);
    const smVel = new Float32Array(SMOKE * 3);
    const smLife = new Float32Array(SMOKE);
    smGeo.setAttribute('position', new THREE.BufferAttribute(smPos, 3));
    smGeo.setAttribute('color', new THREE.BufferAttribute(smCol, 3));
    // fog: false — idle particles are black and parked at the origin; fog would tint all 120 of them
    // and, added together, they showed as a glowing dot in the middle of the stage.
    const smoke = new THREE.Points(smGeo, new THREE.PointsMaterial({
      size: 2.2, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    }));
    smoke.frustumCulled = false;
    scene.add(smoke);
    let smNext = 0;
    const tmpV = new THREE.Vector3();
    const emitSmoke = (rec: HeroRec, n: number) => {
      rec.group.updateMatrixWorld();
      for (let k = 0; k < n; k++) {
        const i = smNext;
        smNext = (smNext + 1) % SMOKE;
        tmpV.set((Math.random() < 0.5 ? -1 : 1) * 1.5, 0.3, -1.95);
        rec.group.localToWorld(tmpV);
        smPos.set([tmpV.x, tmpV.y, tmpV.z], i * 3);
        smVel.set([(Math.random() - 0.5) * 1.5, 0.6 + Math.random() * 0.8, (Math.random() - 0.5) * 1.5], i * 3);
        smLife[i] = 1;
      }
    };

    /* ---------- post-processing: MSAA scene -> sanitize -> bloom -> tone-mapped output ---------- */
    // Post-processing bypasses the canvas' built-in antialiasing, so render into a
    // multisampled target to keep edges clean.
    // Lite mode skips the whole chain: four full-screen passes plus bloom's blur
    // pyramid are what weak GPUs choke on.
    // Edge smoothing on every tier that uses the composer (2 samples on lighter devices, 4 on strong desktops).
    const samples = Math.min(lowPower || isPhone ? 2 : 4, renderer.capabilities.maxSamples);
    const composer = lite ? null : new EffectComposer(renderer, new THREE.WebGLRenderTarget(size0.w, size0.h, { type: THREE.HalfFloatType, samples }));
    composer?.setSize(size0.w, size0.h);
    composer?.setPixelRatio(dpr);
    composer?.addPass(new RenderPass(scene, camera));
    // Drop NaN pixels and clamp over-bright speculars before bloom, so one bad
    // pixel can never be blurred into a flickering black block.
    const sanitize = new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          // Bit test instead of isnan(): GPU drivers may optimise isnan() away.
          if (any(greaterThanEqual(floatBitsToUint(c) & uvec3(0x7fffffffu), uvec3(0x7f800000u)))) c = vec3(0.0);
          gl_FragColor = vec4(clamp(c, 0.0, 8.0), 1.0);
        }`
    });
    // Bloom only for what is genuinely bright (eyes, energon lights, the transformation flash): with the
    // brighter lighting a low threshold put a glowing haze over the robots and the city.
    const bloom = composer ? new UnrealBloomPass(new THREE.Vector2(size0.w, size0.h), 0.22, 0.35, 1.15) : null;
    const outputPass = new OutputPass();
    if (composer && bloom) {
      composer.addPass(sanitize);
      composer.addPass(bloom);
      composer.addPass(outputPass);
    }

    /* ---------- interaction ---------- */
    const mouse = { x: 0, y: 0 };
    let downX = 0, downY = 0, moved = false;
    const raycaster = new THREE.Raycaster();

    const onDown = (cx: number, cy: number) => { downX = cx; downY = cy; moved = false; };
    const onMove = (cx: number, cy: number) => {
      if (Math.abs(cx - downX) + Math.abs(cy - downY) > 8) moved = true;
      mouse.x = (cx / window.innerWidth - 0.5) * 2;
      mouse.y = (cy / window.innerHeight - 0.5) * 2;
    };
    const trySelect = (cx: number, cy: number) => {
      if (moved) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      // Hidden heroes still exist in the scene graph — only test visible ones.
      const groups = Object.values(records).filter((r) => r.group.visible).map((r) => r.group);
      const hits = raycaster.intersectObjects(groups, true);
      if (hits.length) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && !obj.userData.heroKey) obj = obj.parent;
        if (obj && obj.userData.heroKey) selectRef.current(obj.userData.heroKey as string);
      }
    };

    const md = (e: MouseEvent) => onDown(e.clientX, e.clientY);
    const mm = (e: MouseEvent) => onMove(e.clientX, e.clientY);
    const mu = (e: MouseEvent) => trySelect(e.clientX, e.clientY);
    const ts = (e: TouchEvent) => { if (e.touches[0]) onDown(e.touches[0].clientX, e.touches[0].clientY); };
    const tm = (e: TouchEvent) => { if (e.touches[0]) onMove(e.touches[0].clientX, e.touches[0].clientY); };
    const te = (e: TouchEvent) => { if (e.changedTouches[0]) trySelect(e.changedTouches[0].clientX, e.changedTouches[0].clientY); };

    const el = renderer.domElement;
    el.addEventListener('mousedown', md);
    window.addEventListener('mousemove', mm);
    el.addEventListener('mouseup', mu);
    el.addEventListener('touchstart', ts, { passive: true });
    window.addEventListener('touchmove', tm, { passive: true });
    el.addEventListener('touchend', te);

    let redrawOnce = false;   // set on resize: draw one frame even while the scene idles
    const onResize = () => {
      if (!mount) return;
      const s = getSize();
      if (s.w < 2 || s.h < 2) return;
      camera.aspect = s.w / s.h;
      camera.updateProjectionMatrix();
      // A bigger window (or the page moved to a bigger screen) gets a lower scale, so the pixel budget holds.
      DPR_MAX = Math.min(DPR_CAP, budgetDpr(s));
      DPR_MIN = Math.min(DPR_MAX, lite ? 0.85 : 1);
      if (dpr > DPR_MAX) {
        dpr = DPR_MAX;
        renderer.setPixelRatio(dpr);
        composer?.setPixelRatio(dpr);
      }
      renderer.setSize(s.w, s.h);
      redrawOnce = true;   // resizing clears the canvas: draw a fresh frame even if the scene is idling
      composer?.setSize(s.w, s.h);
      bloom?.setSize(s.w, s.h);
      if (reflector) reflector.getRenderTarget().setSize(Math.floor(s.w * reflectScale), Math.floor(s.h * reflectScale));
    };
    window.addEventListener('resize', onResize);
    // Re-sync when the pane goes from hidden (0x0) to visible.
    const ro = new ResizeObserver(onResize);
    ro.observe(mount);

    /* ---------- render loop ---------- */
    const clock = new THREE.Clock();
    const camTarget = new THREE.Vector3(0, 2.6, 18);
    const lookNow = new THREE.Vector3(0, 1.7, -1);
    const lookTarget = new THREE.Vector3(0, 1.7, -1);
    let raf = 0;
    let warmFrames = 0;        // frames rendered so far (shaders compile during these)
    // calibration behind the loading screen (see animate)
    let calibDone = false, readySent = false, pendingCompile = false;
    // Shader builds in flight: compileAsync hands them to the GPU driver's own threads (where the browser supports
    // it), so the page and the loading screen keep running while they finish. The scene is not ready until they do.
    let compilesInFlight = 0;
    const compileBg = () => {
      compilesInFlight++;
      const done = () => { compilesInFlight--; };
      try { renderer.compileAsync(scene, camera).then(done, done); } catch { done(); }
    };
    let calibAcc = 0, calibN = 0, calibWindows = 0;
    let quickChecked = false;   // the one quick look right after the scene first shows (see the frame-time check)
    let skipOdd = false;
    let snapFrames = 0;
    let lastFocus: string | null = null;   // opening a leader page hides the other leaders at once (see below)
    const frameCap = lite;
    let lastDrawAt = 0;
    let perfAcc = 0, perfFrames = 0, slowWindows = 0;
    // Bloom, the mirror floor and shadow maps are the costly extras. If frames still run long,
    // they are switched off for the rest of the visit before the render scale is touched.
    let effectsOn = !!composer || !!reflector || renderer.shadowMap.enabled;
    const dropEffects = () => {
      effectsOn = false;
      if (reflector) reflector.visible = false;
      const fm = floor.material as THREE.MeshStandardMaterial;
      fm.transparent = false;
      fm.opacity = 1;
      key.castShadow = false;
      renderer.shadowMap.enabled = false;
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => { mm.needsUpdate = true; });
      });
      // Let the stylesheet drop its heavier decoration too.
      const cl = document.documentElement.classList;
      cl.remove('tier-high', 'tier-mid');
      cl.add('tier-low');
    };
    // On portrait screens the roster is squeezed toward the middle so all four leaders stay in frame
    // (1 on landscape / desktop, down to about 0.37 on a tall phone, where the outer two would otherwise stand
    // cut in half at the screen edges).
    const homeSpread = () => THREE.MathUtils.clamp(camera.aspect < 0.62 ? camera.aspect * 0.7 : camera.aspect, 0.3, 1);
    const applyDpr = () => {
      renderer.setPixelRatio(dpr);
      composer?.setPixelRatio(dpr);
      onResize();
    };

    const animate = () => {
      raf = requestAnimationFrame(animate);
      // Skip while the canvas has no drawing buffer (pane hidden) to avoid
      // incomplete-framebuffer errors from the post-processing passes.
      if (!renderer.domElement.width || !renderer.domElement.height) return;
      // Behind the opaque loading / entry screen: warm up and calibrate (see below), then idle.
      if ((pausedRef.current || sceneGate.scroll || sceneGate.page || sceneGate.glide) && calibDone && warmFrames > 45 && !redrawOnce) { clock.getDelta(); perfAcc = perfFrames = 0; return; }
      redrawOnce = false;
      // Scrolled down into the page content the scene is mostly covered: draw at half rate.
      // Full rate only while a leader is actually on the events stage.
      const onStage = !!stage?.current.key && !!records[stage.current.key];
      // Low tier: a steady 30 fps instead of an uneven 40–50, which leaves the CPU and GPU free for
      // scrolling and the page's own animations.
      if (frameCap) {
        const now = performance.now();
        if (now - lastDrawAt < 1000 / 31) return;
        lastDrawAt = now;
      }
      const throttled = window.scrollY > window.innerHeight * 0.8 && !onStage;
      if (throttled) {
        skipOdd = !skipOdd;
        if (skipOdd) return;
      }
      // Shaders still compiling in the background: wait without drawing (a draw would stall on them).
      if (compilesInFlight) { clock.getDelta(); return; }
      const rawDt = clock.getDelta();
      warmFrames++;
      // Report ready only after a warm-up: shaders are compiled and the render scale has settled
      // during these frames, so none of that work is left for the entry screen.
      // Behind the loading screen, compile every shader the leaders can need — including the vehicle and
      // transformation materials that are hidden until a car drives in — so the first drive-in never stalls.
      if (warmFrames === 3) {
        const vehs = Object.values(records).map((r) => [r.veh, r.veh.visible] as const);
        vehs.forEach(([v]) => { v.visible = true; });
        compileBg();
        // Also build the lighter shaders used once the effects are dropped (no shadows), so that if this device
        // turns out to be too slow, dropping them later is a quick swap instead of a multi-second recompile.
        if (renderer.shadowMap.enabled) {
          const markAll = () => scene.traverse((o) => {
            const m = (o as THREE.Mesh).material;
            if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => { mm.needsUpdate = true; });
          });
          // exactly the state dropEffects() leaves: no shadow map, the key light no longer casting
          renderer.shadowMap.enabled = false;
          key.castShadow = false;
          markAll();
          compileBg();
          renderer.shadowMap.enabled = true;
          key.castShadow = true;
          markAll();
        }
        vehs.forEach(([v, was]) => { v.visible = was; });
      }
      // Calibration, all behind the loading screen, so nothing is left to settle after ENTER: the scene keeps
      // drawing in short windows of 15 frames; each window either drops the effects (bloom, mirror floor,
      // shadows) if the device is far too slow for them, steps the render scale down if it is a little slow, or
      // confirms it is smooth. Only then is the scene reported ready (at most 8 windows).
      if (pendingCompile) {
        pendingCompile = false;
        const vehs = Object.values(records).map((r) => [r.veh, r.veh.visible] as const);
        vehs.forEach(([v]) => { v.visible = true; });
        compileBg();
        vehs.forEach(([v, was]) => { v.visible = was; });
      } else if (!calibDone && warmFrames >= 12) {
        if (rawDt < 1) { calibAcc += rawDt; calibN++; }
        if (calibN >= 15) {
          const avg = calibAcc / calibN;
          calibAcc = calibN = 0;
          calibWindows++;
          if (avg > 1 / 40 && effectsOn) { dropEffects(); pendingCompile = true; }
          else if (avg > 1 / 52 && dpr > DPR_MIN) { dpr = Math.max(DPR_MIN, +(dpr - 0.15).toFixed(2)); applyDpr(); }
          else calibDone = true;
          if (calibWindows >= 8) calibDone = true;
        }
      }
      if (compilesInFlight) return;   // just handed shaders to the driver: draw again once they are built
      if (calibDone && !readySent && warmFrames >= 40 && !pendingCompile) {
        readySent = true;
        quickChecked = true;   // already measured: no second guess the moment the scene shows
        onReadyRef.current?.();
      }
      // Adaptive resolution: step the render scale down quickly when frames run long,
      // and back up only after sustained headroom (each change reallocates targets).
      // While scrolled down only every other frame is drawn (and the low tier draws at half rate),
      // so scale the gap to compare like for like.
      const frameDt = rawDt / ((throttled ? 2 : 1) * (frameCap ? 2 : 1));
      if (!pausedRef.current && warmFrames > 30 && frameDt < 0.25) {
        perfAcc += frameDt;
        perfFrames++;
        // First half-second after the scene comes into view: a device far too slow for the effects (under ~30 fps)
        // sheds them at once, instead of showing a stalling, glowing arena for the usual two-window wait.
        if (effectsOn && !quickChecked && perfAcc > 0.5) {
          quickChecked = true;
          if (perfAcc / perfFrames > 1 / 30) { dropEffects(); perfAcc = perfFrames = 0; slowWindows = 0; }
        }
        if (perfAcc > 1.2) {
          const avg = perfAcc / perfFrames;
          perfAcc = perfFrames = 0;
          // Below ~52 fps counts as slow: 45–55 fps is smooth on paper but judders on a 60 Hz screen.
          slowWindows = avg > 1 / 52 ? slowWindows + 1 : 0;
          // Two slow windows in a row, so a one-off shader-compile stall doesn't trigger it.
          if (slowWindows >= 2 && effectsOn) {
            dropEffects();
          } else if (slowWindows && effectsOn) {
            // wait for the next window before deciding
          } else if (avg > 1 / 52 && dpr > DPR_MIN) {
            dpr = Math.max(DPR_MIN, +(dpr - 0.15).toFixed(2));
            applyDpr();
          }
          // (the scale only ever steps down after the calibration: a step back up would be another hitch)
        }
      } else {
        perfAcc = perfFrames = 0;
      }
      const dt = Math.min(rawDt, 0.05);
      const time = reduceMotion ? 0 : clock.elapsedTime;
      const focus = focusRef.current;

      // First visit to a hero: it arrives as its vehicle, skids to centre stage and transforms.
      const req = introRef.current;
      if (req && req.id !== lastIntroId) {
        lastIntroId = req.id;
        const rec = records[req.key];
        if (rec && !reduceMotion) {
          rec.introStart = clock.elapsedTime;
          rec.introFrom = DRIVE_FROM;
          rec.introTo = 0;
          rec.introCam = true;
          rec.locked = false;
          rec.group.visible = true;
          rec.group.position.set(DRIVE_FROM, GROUND_Y, 0);
          rec.group.rotation.y = Math.PI / 2;
          rec.materials.forEach((m) => { m.opacity = m.userData.base ?? 1; });
          rec.veh.visible = true;
          rec.veh.position.set(0, 0, 0);
          rec.veh.rotation.set(0, 0, 0);
          rec.panels.forEach((p) => {
            p.obj.position.copy(p.p0);
            p.obj.rotation.copy(p.r0);
            p.obj.scale.setScalar(1);
          });
          rec.rig.visible = false;
          applyUnfold(rec, 0);
          introRec = rec;
          camera.position.set(4, 0.2, 13);
          lookNow.set(-18, -1.5, 0);
        }
      }

      // Events stage (scrolling the events section): one leader on the floor, the rest hidden.
      const st = stage?.current;
      const staging = !focus && !!st?.key;
      // Visible half-width of the stage floor (z = 0) at the current camera distance.
      const halfW = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.abs(camera.position.z) * camera.aspect;
      if (st && st.introId !== lastStageIntro) {
        lastStageIntro = st.introId;
        const rec = records[st.introKey];
        if (rec && !reduceMotion && !focus) {
          rec.introStart = clock.elapsedTime;
          rec.introFrom = st.fromU * halfW;
          rec.introTo = st.standU * halfW;
          rec.introCam = false;
          rec.locked = false;
          rec.group.visible = true;
          rec.group.position.set(rec.introFrom, GROUND_Y, 0);
          rec.group.rotation.y = Math.sign(rec.introTo - rec.introFrom) * Math.PI / 2;
          rec.materials.forEach((m) => { m.opacity = m.userData.base ?? 1; });
          rec.veh.visible = true;
          rec.veh.position.set(0, 0, 0);
          rec.veh.rotation.set(0, 0, 0);
          rec.panels.forEach((p) => {
            p.obj.position.copy(p.p0);
            p.obj.rotation.copy(p.r0);
            p.obj.scale.setScalar(1);
          });
          rec.rig.visible = false;
          applyUnfold(rec, 0);
          introRec = rec;
        }
      }

      // Theme tint: the gate, backlight, sky glow and warm beams take on the inspected hero's colour.
      accentTarget.set(focus ? heroByKey(focus)!.colors.glow : DEFAULT_ACCENT);
      accentNow.lerp(accentTarget, 0.04);
      gateMat.color.copy(accentNow).multiplyScalar(1.6);
      gateGlowMat.color.copy(accentNow).multiplyScalar(0.32);
      gateLight.color.copy(accentNow);
      skyMat.uniforms.uGlow.value.copy(accentNow).multiplyScalar(0.28);
      skyMat.uniforms.uTime.value = time;
      beams.forEach((b) => {
        if (b.warm) b.mat.uniforms.uColor.value.copy(accentNow);
        b.mesh.rotation.z = b.tilt + Math.sin(time * 0.25 + b.phase) * 0.22;
      });
      segs.rotation.z += reduceMotion ? 0 : dt * 0.06;
      beaconMat.opacity = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(time * 2.4), 6);
      // Once a header jump has landed, the instant hide applies for a couple of frames, then normal fades resume.
      if (stage?.current.snapHide && !sceneGate.gliding && ++snapFrames > 2) { stage.current.snapHide = false; snapFrames = 0; }

      // A leader page just opened: the other leaders vanish on this very frame instead of fading out
      // around the subject (they used to stay visible for a moment, standing next to its vehicle).
      const snapFocus = !!focus && focus !== lastFocus;
      lastFocus = focus;
      HEROES.forEach((hero) => {
        const rec = records[hero.key];
        const focused = focus === hero.key;
        const row = staging ? st!.rows[hero.key] : undefined;
        const staged = !!row;
        // Just lost the stage but still on screen: keep it visible while it walks off the edge.
        const leaving = staging && !staged && st!.leaveKey === hero.key && rec.group.visible
          && Math.abs(rec.group.position.x) < halfW * 1.15;
        const hidden = (!!focus && !focused) || (staging && !staged && !leaving);
        if (hidden && ((st?.snapHide && rec.introStart < 0) || snapFocus)) {
          rec.materials.forEach((m) => { m.opacity = 0; if (m.userData.solid) m.transparent = true; });
          rec.group.visible = false;
        }

        // Fade + fully remove the non-inspected heroes so they never overlap the subject.
        const targetOpacity = hidden ? 0 : 1;
        rec.materials.forEach((m) => {
          m.opacity += (targetOpacity * (m.userData.base ?? 1) - m.opacity) * 0.14;
          if (m.userData.solid) m.transparent = m.opacity < 0.995;
        });
        if (hidden) {
          if (rec.materials[0].opacity < 0.04) rec.group.visible = false;
        } else {
          rec.group.visible = true;
        }

        // Leaving a hero mid-transform (e.g. tapping Home right after opening it): stop the
        // intro at once and snap the rig to its finished pose so it eases straight back home.
        if (!focused && !staged && rec.introStart >= 0) {
          applyUnfold(rec, 1);
          rec.panels.forEach((p) => { p.obj.position.copy(p.p0); p.obj.rotation.copy(p.r0); p.obj.scale.setScalar(1); });
          rec.rig.visible = true;   // aborting during drive-in: show the robot body (the car never finished transforming)
          rec.veh.visible = false;
          rec.ring.scale.setScalar(1);
          rec.introStart = -1;
          if (introRec === rec) introRec = null;
          headBeam.intensity = 0;
        }

        // Inspected hero walks to centre stage on the floor; the rest hold their roster marks.
        const g = rec.group;
        const ease = focused ? 0.1 : staged ? 0.09 : 0.14;
        const tx = focused ? 0 : row ? row.u * halfW : hero.layout.x * homeSpread();
        const prevX = g.position.x;
        rec.wasStaged = staged;
        if (row) {
          // Roster: locked to its board, no easing, so robot and board scroll as one.
          const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.abs(camera.position.z);
          g.position.set(tx, GROUND_Y - row.dy * halfH, 0);
        } else if (leaving) {
          // Walk (briskly) to the edge it was headed for; it hides once fully off screen.
          rec.stageHidden = true;
          g.position.x += (st!.leaveU * halfW - g.position.x) * 0.11;
          g.position.y += (GROUND_Y - g.position.y) * 0.11;
          g.position.z += (0 - g.position.z) * 0.11;
        } else if (staging && !staged) {
          // Off stage while the events stage runs: stays hidden where it is.
          rec.stageHidden = true;
        } else if (!staging && rec.stageHidden) {
          // Stage over (back on the main page): it is invisible right now, so drop it straight home.
          rec.stageHidden = false;
          g.position.set(hero.layout.x * homeSpread(), rec.baseY, hero.layout.z);
        } else {
          g.position.x += (tx - g.position.x) * ease;
          g.position.z += ((focused || staged ? 0 : hero.layout.z) - g.position.z) * ease;
          g.position.y += ((focused || staged ? GROUND_Y : rec.baseY) - g.position.y) * ease;
        }


        if (staged && rec.introStart < 0) {
          // Allspark roster: stands still beside its board, turned a little towards the camera.
          g.rotation.y = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z) * 0.6;
        } else if (leaving && rec.introStart < 0) {
          // On the events stage: face the way it travels while crossing, then turn to the camera.
          const vx = (g.position.x - prevX) / Math.max(dt, 1e-4);
          const want = Math.abs(vx) > 1.2 ? Math.sign(vx) * Math.PI / 2 : Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z) * 0.6;
          const wrapped = Math.atan2(Math.sin(g.rotation.y), Math.cos(g.rotation.y));
          g.rotation.y = wrapped + (want - wrapped) * 0.12;
        } else if (focused) {
          if (rec.introStart < 0) g.rotation.y += reduceMotion ? 0 : dt * 0.22;   // slow turntable
        } else {
          const wrapped = Math.atan2(Math.sin(g.rotation.y), Math.cos(g.rotation.y));
          const faceCam = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z);
          g.rotation.y = wrapped + (faceCam * 0.55 + Math.sin(time * 0.3 + rec.phase) * 0.06 - wrapped) * 0.05;
        }
        // Idle "action" pose (per event) whenever the robot is standing, not mid-transform.
        // In the roster it holds one fixed frame of that pose and the head does not follow the mouse.
        if (staged && rec.introStart < 0) {
          applyAction(rec, hero, 0, false);
          rec.head.rotation.y = rec.act.headYaw;
          rec.head.rotation.x = rec.act.headPitch;
        } else {
          if (rec.introStart < 0 && !reduceMotion) applyAction(rec, hero, time, focused);
          else resetAction(rec);
          rec.head.rotation.y += (mouse.x * 0.35 + rec.act.headYaw - rec.head.rotation.y) * 0.08;
          rec.head.rotation.x += (mouse.y * 0.15 + rec.act.headPitch - rec.head.rotation.x) * 0.08;
        }

        let power = 1;
        if (rec.introStart >= 0) {
          const t = clock.elapsedTime - rec.introStart;
          const sc = hero.layout.scale * 0.8;
          if (t < TF_START) {
            // Drive in: hard braking into a sideways skid that ends nose-to-camera.
            const u = Math.min(t / DRIVE, 1);
            const prevX = g.position.x;
            g.position.set(rec.introTo + (rec.introFrom - rec.introTo) * Math.pow(1 - u, 3), GROUND_Y, 0);
            g.rotation.y = Math.sign(rec.introTo - rec.introFrom) * (Math.PI / 2) * (1 - easeIO(t, DRIVE - 0.7, TF_START));
            const speed = Math.abs(g.position.x - prevX) / Math.max(dt, 1e-4) / sc;
            rec.wheels.forEach((w) => { w.obj.rotation.x += (speed * dt) / w.r; });
            const brake = Math.sin(Math.PI * THREE.MathUtils.clamp((t - (DRIVE - 0.8)) / 1.1, 0, 1));
            rec.veh.rotation.x = 0.07 * brake;     // nose dives under braking
            rec.veh.rotation.z = -0.05 * brake;    // body roll through the skid
            rec.veh.position.y = rec.vehicle === 'tank' ? 0.25 + Math.sin(t * 7) * 0.05 : 0;
            if (rec.vehicle === 'tank') emitSmoke(rec, 1);
            else if (t > DRIVE - 0.75 && t < DRIVE + 0.15) emitSmoke(rec, 3);
            // Panels shiver as they unlatch, just before breaking away.
            if (t > TF_START - 0.25) {
              rec.panels.forEach((p) => {
                p.obj.position.set(p.p0.x + (Math.random() - 0.5) * 0.04, p.p0.y + (Math.random() - 0.5) * 0.04, p.p0.z);
              });
            }
            g.updateMatrixWorld();
            headBeam.position.set(0, 1.1, 3.4);
            g.localToWorld(headBeam.position);
            headBeam.target.position.set(0, -0.5, 14);
            g.localToWorld(headBeam.target.position);
            headBeam.color.set(0xfff1d6);
            headBeam.intensity = 260;
          } else {
            // Transform: armour panels peel off along arcs onto the robot while it unfolds and stands.
            g.position.set(rec.introTo, GROUND_Y, 0);
            g.rotation.y = 0;
            rec.veh.rotation.set(0, 0, 0);
            rec.veh.position.y = 0;
            rec.rig.visible = true;
            headBeam.intensity *= 0.85;
            const tt = t - TF_START;
            applyUnfold(rec, Math.min(tt / TF, 1));
            rec.panels.forEach((p) => {
              const u = THREE.MathUtils.clamp((tt - p.delay) / 0.75, 0, 1);
              const e = easeIO(u, 0, 1);
              const a = 1 - e;
              // Quadratic Bézier arc from the vehicle pose to the matching robot armour.
              p.obj.position.set(
                a * a * p.p0.x + 2 * a * e * p.mid.x + e * e * p.target.x,
                a * a * p.p0.y + 2 * a * e * p.mid.y + e * e * p.target.y,
                a * a * p.p0.z + 2 * a * e * p.mid.z + e * e * p.target.z
              );
              p.obj.rotation.set(p.r0.x + p.spin.x * e, p.r0.y + p.spin.y * e, p.r0.z + p.spin.z * e);
              p.obj.scale.setScalar(u < 0.7 ? 1 : Math.max(0.001, 1 - (u - 0.7) / 0.3));
            });
            if (t >= INTRO_LOCK && !rec.locked) {
              rec.locked = true;
              rec.veh.visible = false;
              burst(new THREE.Vector3(rec.introTo, GROUND_Y + 4.3 * sc, 0.4), hero.colors.glow);
            }
            const rt = t - INTRO_LOCK;
            rec.ring.scale.setScalar(rt > 0 && rt < 0.8 ? 1 + rt * 5 : 1);
            // Optics stay dim while transforming, then flicker on at lock-in.
            power = t < INTRO_LOCK ? 0.15 : t < INTRO_LOCK + 0.35 ? (Math.random() > 0.45 ? 1.6 : 0.2) : 1;
            if (t > INTRO_END) {
              applyUnfold(rec, 1);
              rec.panels.forEach((p) => {
                p.obj.position.copy(p.p0);
                p.obj.rotation.copy(p.r0);
                p.obj.scale.setScalar(1);
              });
              rec.veh.visible = false;
              rec.ring.scale.setScalar(1);
              rec.introStart = -1;
              if (introRec === rec) introRec = null;
              headBeam.intensity = 0;
            }
          }
        }
        const pulse = power * (focused ? 1.25 : 1) * (0.88 + 0.12 * Math.sin(time * 2.5 + rec.phase));
        rec.emissives.forEach((m) => { m.emissiveIntensity = m.userData.emi * pulse; });
        // Ambulance light bar strobes while it drives in.
        if (rec.siren && rec.introStart >= 0 && clock.elapsedTime - rec.introStart < TF_START) {
          const on = Math.sin(clock.elapsedTime * 16) > 0;
          rec.siren[0].emissiveIntensity = on ? 5 : 0.3;
          rec.siren[1].emissiveIntensity = on ? 0.3 : 5;
        }
      });

      if (introRec && introRec.introCam) {
        // Intro camera: tracks the vehicle in low, then rises and pushes in as the robot stands.
        const it = clock.elapsedTime - introRec.introStart;
        const gp = introRec.group.position;
        // portrait phones: further back and aimed lower, so the robot (and the vehicle before it) stands above
        // the phone's bottom bar instead of behind it
        const pl = camera.aspect < 0.8 ? 1 : 0;
        if (it < TF_START) {
          camTarget.set(gp.x * 0.3 + 3.5, 0.3, 12.5 + 4 * pl);
          lookTarget.set(gp.x * 0.85, -1.2 - 0.8 * pl, 0);
        } else {
          const k = easeIO(it, TF_START, INTRO_LOCK);
          camTarget.set(3.5 - 3.5 * k + mouse.x * 0.3, 0.3 + (2.1 - 0.6 * pl) * k, 12.5 + 4 * pl + (1.5 + 3 * pl) * k);
          lookTarget.set(0, -1.2 - 0.8 * pl + (3.1 - 1.1 * pl) * k, 0);
        }
      } else if (!focus) {
        // Sideways drift is kept small so the gate ring stays centred behind the hero wordmark;
        // tall phone screens only see a narrow slice of the stage, so pull the camera back (see homeSpread).
        camTarget.set(mouse.x * 0.25 + Math.sin(time * 0.08) * 0.1, 2.6 + mouse.y * 0.5, 18 + (1 - homeSpread()) * 23);
        // ...and aim higher so the roster sits lower, clear of the title and countdown card.
        lookTarget.set(0, 1.7 + (1 - homeSpread()) * 3.6, -1);
      } else {
        // Fixed centre-stage framing for whichever hero is inspected (portrait phones: further back and aimed
        // lower, so the whole robot stands clear of the bottom bar).
        const pl = camera.aspect < 0.8 ? 1 : 0;
        camTarget.set(mouse.x * 0.8, 2.4 - 0.6 * pl + mouse.y * 0.4, 14 + 7 * pl);
        lookTarget.set(0, 1.9 - 1.9 * pl, 0);
      }
      // Frame-rate independent easing, so the camera keeps up on slow devices too.
      const camK = 1 - Math.exp(-(introRec && introRec.introCam ? 5.7 : 3.1) * Math.min(rawDt, 0.5));
      camera.position.lerp(camTarget, camK);
      lookNow.lerp(lookTarget, camK);
      if (shakeT >= 0) {
        shakeT += dt;
        const a = Math.max(0, 0.18 * (1 - shakeT / 0.45));
        camera.position.x += (Math.random() - 0.5) * a;
        camera.position.y += (Math.random() - 0.5) * a;
        if (shakeT > 0.45) shakeT = -1;
      }
      camera.lookAt(lookNow);

      // Floor stands fill the free space between each screen edge and whichever is nearer:
      // the countdown (a fixed 672px-wide block) or the legs of the side robots. They
      // scale with the viewport so they never overlap either. The 1.15 factor covers
      // the extra projected width of the angled board.
      const showStands = !focus && !introRec && !staging && standMQ.matches;
      const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      const halfPx = (mount.clientWidth || window.innerWidth) / 2;
      const legNdc = Math.max(...['megatron', 'bumblebee'].map((k) => {
        const L = heroByKey(k)!.layout;
        return (Math.abs(L.x) + 1.1 * L.scale * 0.8) / ((18 - L.z) * tanH);
      }));
      const outerNdc = 1 - 18 / halfPx;
      const innerNdc = Math.max((336 + 46) / halfPx, legNdc + 24 / halfPx);
      const freeNdc = Math.max(0, outerNdc - innerNdc);
      const centreNdc = (outerNdc + innerNdc) / 2;
      const standScale = THREE.MathUtils.clamp(freeNdc / (1.15 * STAND_W / (STAND_DEPTH * tanH)), 0.3, 1.6);
      stands.forEach(({ grp, side }) => {
        grp.visible = showStands;
        if (!showStands) return;
        grp.scale.setScalar(standScale);
        grp.position.x = side * centreNdc * tanH * STAND_DEPTH;
        grp.position.z = 18 - STAND_DEPTH;
        grp.lookAt(grp.position.x * 0.55, GROUND_Y, 18);
      });

      if (sparkT >= 0) {
        sparkT += dt;
        for (let i = 0; i < SPARKS; i++) {
          sVel[i * 3 + 1] -= 9.8 * dt;
          sPos[i * 3] += sVel[i * 3] * dt;
          sPos[i * 3 + 1] += sVel[i * 3 + 1] * dt;
          sPos[i * 3 + 2] += sVel[i * 3 + 2] * dt;
          if (sPos[i * 3 + 1] < GROUND_Y) {
            sPos[i * 3 + 1] = GROUND_Y;
            sVel[i * 3 + 1] *= -0.35;
            sVel[i * 3] *= 0.7;
            sVel[i * 3 + 2] *= 0.7;
          }
        }
        sGeo.attributes.position.needsUpdate = true;
        sMat.opacity = Math.max(0, 1 - sparkT / 1.4);
        if (sparkT > 1.4) sparkT = -1;
      }
      flash.intensity *= 0.9;
      if (bloom) bloom.strength = 0.3 + Math.min(flash.intensity / 900, 1) * 0.9;

      // Sky life: drifting cloud banks and mist, crossing air traffic with strobes.
      if (!reduceMotion) {
        cloudLayers.forEach((tx, i) => { tx.offset.x += dt * 0.0015 * (i % 2 ? 1 : -1); });
        mistLayers.forEach((tx, i) => { tx.offset.x += dt * 0.004 * (i + 1); tx.offset.y += dt * 0.002; });
      }
      craft.forEach((c, i) => {
        const u = (((c.phase + time * c.speed) % 1) + 1) % 1;
        const x = -130 + u * 260;
        cPos.set([x, c.y, c.z, x + 1.4, c.y - 0.1, c.z], i * 6);
        const strobe = Math.pow(Math.max(0, Math.sin(time * 5 + i * 1.3)), 18);
        cCol.set([strobe, strobe, strobe, 1.0, 0.15, 0.1], i * 6);
      });
      cGeo.attributes.position.needsUpdate = true;
      cGeo.attributes.color.needsUpdate = true;

      // A couple of neon billboards buzz and flicker.
      boards.forEach((m, i) => {
        if (i % 3 === 1 && Math.random() < 0.015) m.color.setScalar(0.22);
        else m.color.lerp(boardBright, 0.2);
      });
      // Tyre smoke drifts, spreads and fades.
      for (let i = 0; i < SMOKE; i++) {
        if (smLife[i] <= 0) {
          smCol[i * 3] = smCol[i * 3 + 1] = smCol[i * 3 + 2] = 0;
          continue;
        }
        smLife[i] -= dt * 0.8;
        smPos[i * 3] += smVel[i * 3] * dt;
        smPos[i * 3 + 1] += smVel[i * 3 + 1] * dt;
        smPos[i * 3 + 2] += smVel[i * 3 + 2] * dt;
        smVel[i * 3] *= 0.97;
        smVel[i * 3 + 2] *= 0.97;
        const c = Math.max(0, smLife[i]) * 0.22;
        smCol[i * 3] = c;
        smCol[i * 3 + 1] = c * 1.02;
        smCol[i * 3 + 2] = c * 1.08;
      }
      smGeo.attributes.position.needsUpdate = true;
      smGeo.attributes.color.needsUpdate = true;

      if (!reduceMotion) {
        const arr = eGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < EMBERS; i++) {
          arr[i * 3 + 1] += eVel[i] * dt;
          arr[i * 3] += Math.sin(time * 0.6 + i) * 0.004;
          if (arr[i * 3 + 1] > GROUND_Y + 16) {
            arr[i * 3 + 1] = GROUND_Y;
            arr[i * 3] = (Math.random() - 0.5) * 44;
          }
        }
        eGeo.attributes.position.needsUpdate = true;
      }

      if (composer && effectsOn) {
        renderer.shadowMap.needsUpdate = true;
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };
    animate();

    /* ---------- cleanup ---------- */
    return () => {
      cancelAnimationFrame(raf);
      boardFeed.redraw = null;
      el.removeEventListener('mousedown', md);
      window.removeEventListener('mousemove', mm);
      el.removeEventListener('mouseup', mu);
      el.removeEventListener('touchstart', ts);
      window.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      window.removeEventListener('resize', onResize);
      ro.disconnect();

      reflector?.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => m.dispose());
        }
      });
      textures.forEach((t) => t.dispose());
      composer?.dispose();
      bloom?.dispose();
      outputPass.dispose();
      sanitize.dispose();
      envDisposed = true;
      pmrem.dispose();
      envRT.dispose();
      renderer.dispose();
      if (mount && renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement);
    };
  }, []);

  // Full window width (100vw, under the scrollbar too): the main page has no scrollbar and the rest of the site
  // has one, and a canvas that resized at every switch was wiped for a frame (a black flash).
  return <div ref={mountRef} className="fixed top-0 bottom-0 left-0 w-screen z-0" />;
};

/* ============================ MOTION ============================== */
// Fest palette combination: red, yellow, purple, Ratchet-cyan — spread across repeated UI
// groups (countdown, stat tiles, entry motes) so the site reads multi-colour, not all-yellow.
const QUAD = [
  { text: 'text-rose-400',    border: 'border-rose-500/50',    glow: 'shadow-[0_0_26px_rgba(244,63,94,0.22)]',  dot: '#fb7185' },   // red
  { text: 'text-amber-400',   border: 'border-amber-500/50',   glow: 'shadow-[0_0_26px_rgba(250,204,21,0.22)]', dot: '#fbbf24' },   // yellow
  { text: 'text-fuchsia-400', border: 'border-fuchsia-500/50', glow: 'shadow-[0_0_26px_rgba(217,70,239,0.22)]', dot: '#e879f9' },   // purple
  { text: 'text-cyan-400',    border: 'border-cyan-500/50',    glow: 'shadow-[0_0_26px_rgba(34,211,238,0.22)]', dot: '#22d3ee' }    // cyan
];

// Cards sit on a neutral border; their theme border and glow only light up on hover.
const onHover = (cls: string) => cls.split(' ').map((c) => `hover:${c}`).join(' ');

const GATE_MOTES = Array.from({ length: 26 }, (_, i) => {
  const r = (n: number) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
  return { left: r(1) * 100, size: 1.5 + r(2) * 2.5, dur: 9 + r(3) * 10, delay: -r(4) * 18, color: QUAD[Math.floor(r(5) * 4) % 4].dot };
});

const MOTION_CSS = `
/* HUD boxes (HudBox): the DATES panel's look. The outer layer is the gold-to-cyan edge, the inner the panel. */
.hud-box { --hc: 14px; position: relative; padding: 1px;
  background: linear-gradient(135deg, rgba(250,204,21,.75), rgba(34,211,238,.35) 60%, rgba(250,204,21,.5));
  clip-path: polygon(var(--hc) 0, 100% 0, 100% calc(100% - var(--hc)), calc(100% - var(--hc)) 100%, 0 100%, 0 var(--hc)); }
.hud-box-lg { --hc: 18px; }
.hud-box-xl { --hc: 24px; padding: 1.5px; }
.hud-box-in { position: relative; height: 100%;
  background: linear-gradient(180deg, rgba(15,23,42,.97), rgba(3,7,18,.97));
  clip-path: polygon(calc(var(--hc) - 1px) 0, 100% 0, 100% calc(100% - var(--hc) + 1px), calc(100% - var(--hc) + 1px) 100%, 0 100%, 0 calc(var(--hc) - 1px)); }
.hud-lbl { display: flex; align-items: center; gap: .5rem; font-family: 'Archivo', sans-serif; font-stretch: 112%; font-weight: 800;
  text-transform: uppercase; letter-spacing: .16em; font-size: .72rem; color: #a5f3fc; text-shadow: 0 0 12px rgba(34,211,238,.45); }
.hud-dia { width: 6px; height: 6px; flex-shrink: 0; transform: rotate(45deg); background: #22d3ee; box-shadow: 0 0 6px rgba(34,211,238,.8); }
.hud-val { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; line-height: 1; color: #fff; text-transform: uppercase;
  letter-spacing: .01em; word-spacing: .12em; }
/* Registration popup in the event boxes' HUD look: chamfered corners everywhere, cyan diamond labels, gold-lit picks */
.reg-hud .reg-scroll { scrollbar-width: thin; scrollbar-color: rgba(250,204,21,.6) transparent; }
.reg-hud .rounded, .reg-hud .rounded-lg, .reg-hud .rounded-xl, .reg-hud .rounded-2xl, .reg-hud .rounded-3xl {
  border-radius: 0 !important; clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px); }
.reg-hud input, .reg-hud select, .reg-hud textarea { border-radius: 0 !important; background: #050913 !important; }
.reg-hud input:focus, .reg-hud select:focus, .reg-hud textarea:focus { border-color: rgba(250,204,21,.75) !important; }
.reg-hud .reg-lbl { display: flex; align-items: center; gap: .5rem; margin-bottom: .55rem; font-family: 'Archivo', sans-serif; font-stretch: 112%;
  font-weight: 800; text-transform: uppercase; letter-spacing: .16em; font-size: .7rem; color: #a5f3fc; text-shadow: 0 0 12px rgba(34,211,238,.45); }
.reg-hud .reg-lbl::before { content: ''; width: 6px; height: 6px; flex-shrink: 0; transform: rotate(45deg); background: #22d3ee; box-shadow: 0 0 6px rgba(34,211,238,.8); }
/* a picked choice (pass, day, team size, event) is the site's gold key, like MY PASS and GENERATE PASS */
.reg-hud button[aria-pressed="true"] { border-color: transparent !important; box-shadow: none;
  background: linear-gradient(180deg, rgba(255,255,255,.55) 0 1px, transparent 1px), linear-gradient(180deg, #fde047, #fbbf24 55%, #f59e0b) !important; }
.reg-hud button[aria-pressed="true"], .reg-hud button[aria-pressed="true"] * { color: #1a1200 !important; text-shadow: none !important; }
.reg-hud button[aria-pressed="true"] .hud-val { color: #1a1200 !important; }
.reg-hud button[aria-pressed="true"] [class*="border"] { border-color: rgba(26,18,0,.6) !important; }
.reg-hud button[aria-pressed="false"] { background: rgba(3,7,18,.85); }
.reg-hud .reg-tile { padding-top: .7rem; padding-bottom: .7rem; }
.reg-hud .reg-close { background: linear-gradient(180deg, rgba(148,163,184,.14) 0 1px, transparent 1px), #111a2c;
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); z-index: 2; }
@media (min-width: 1024px) {
  .reg-hud .hud-title { font-size: 2.6rem; }
  .reg-hud input { padding-top: .55rem !important; padding-bottom: .55rem !important; }
  .reg-hud .reg-tile { padding-top: .5rem; padding-bottom: .5rem; }
  .reg-hud .reg-tile .hud-val { font-size: 1.35rem; }
  .reg-hud .reg-tile > span:first-child { white-space: nowrap; letter-spacing: .06em; }
  .reg-hud input { padding-left: .65rem !important; padding-right: .5rem !important; }
  .reg-hud button[aria-pressed] { padding-top: .55rem; padding-bottom: .55rem; }
  .reg-hud .reg-lbl { margin-bottom: .4rem; }
  .reg-hud .hud-box-in.px-4 { padding-top: .6rem; padding-bottom: .65rem; }
  .reg-hud .hud-box-in .hud-val.text-2xl { font-size: 1.3rem; }
  .reg-hud .hud-box-in .hud-val.text-3xl { font-size: 1.6rem; }
}
/* the venue line under the time in the Time & venue box */
.hud-place { margin-top: .55rem; display: flex; align-items: center; gap: .4rem; font-size: .8rem; font-weight: 600; color: #cbd5e1; }
.hud-place svg { color: #67e8f9; }
/* a leader page's event details wait for the transformation sequence, then fade up */
.intro-wait { visibility: hidden; opacity: 0; }
.intro-show { animation: introShow .6s ease-out both; }
@keyframes introShow { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .intro-show { animation: none; } }
.hud-sub { font-family: 'IBM Plex Sans', ui-sans-serif, sans-serif; font-size: .68rem; font-weight: 700; letter-spacing: .14em;
  text-transform: uppercase; color: #fcd34d; }
.hud-title { font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 900; line-height: .95; text-transform: uppercase; letter-spacing: .01em; color: #fff; }
.hud-rank { display: block; font-family: 'Archivo', sans-serif; font-stretch: 112%; font-weight: 800; font-size: .62rem; letter-spacing: .18em;
  text-transform: uppercase; color: #67e8f9; }
.hud-num { flex-shrink: 0; min-width: 1.9rem; padding: .1rem .35rem; text-align: center; font-family: ui-monospace, monospace; font-size: .7rem; font-weight: 700;
  color: #0b0f17; background: linear-gradient(180deg, #fde047, #f59e0b);
  clip-path: polygon(5px 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%, 0 5px); }
.hud-seg { display: flex; gap: 4px; }
.hud-seg span { height: 4px; flex: 1; background: rgba(51,65,85,.7); }
.hud-seg span.is-on { background: rgba(251,191,36,.8); }
.ev-modal { box-shadow: none; filter: drop-shadow(0 0 30px rgba(250,204,21,.15)); }

/* CountUp: amounts rise into place as they count (tabular figures keep the width steady) */
.cu { display: inline-block; font-variant-numeric: tabular-nums; opacity: .25; transform: translateY(.35em);
  /* gradient-text parents (gold / silver / bronze): the moving inner text carries the same gradient itself */
  background: inherit; -webkit-background-clip: text; background-clip: text;
  transition: opacity .5s ease, transform .7s cubic-bezier(.2,.8,.2,1); }
.cu.cu-on { opacity: 1; transform: none; }

/* Roster leader cards in the HUD box theme: on hover the edge takes the leader's colour */
.leader-card.hud-box:hover, .leader-card.hud-box:focus-visible { background: linear-gradient(135deg, var(--c), rgba(34,211,238,.6) 55%, var(--c)); }

/* Footer: the fest's name across the full width (sized to fit: 11 condensed characters ≈ 5.6em) */
.ft-mark { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; text-transform: uppercase; text-align: center;
  line-height: .78; letter-spacing: .01em; white-space: nowrap; font-size: min(16.5vw, 13.8rem); padding-bottom: .06em; }
.ft-mark-a { background: linear-gradient(180deg, #f8fafc 0%, #cbd5e1 40%, rgba(100,116,139,.35) 78%, rgba(15,23,42,0) 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent; }
.ft-mark-b { background: linear-gradient(180deg, #fde68a 0%, #f59e0b 45%, rgba(180,83,9,.35) 78%, rgba(15,23,42,0) 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent; }
/* The footer's apostrophe is an idea bulb, drawn: glass, filament and screw base. Every 5 s it flickers twice like a
   bulb catching, then lights gold with a white-hot filament, a halo and rays, holds, and switches off again. */
.ft-bulb { position: relative; display: inline-block; vertical-align: top; width: .42em; height: .62em; margin: .02em .02em 0 -.02em; isolation: isolate; }
.ft-bulb::after { content: ''; position: absolute; z-index: -1; left: 50%; top: 32%; width: 1.3em; height: 1.3em; transform: translate(-50%, -50%) scale(.4);
  border-radius: 50%; background: radial-gradient(circle, rgba(253,224,71,.5) 0%, rgba(250,204,21,.2) 38%, transparent 70%);
  opacity: 0; animation: ftHalo 5s ease-in-out infinite; animation-delay: 1.2s; pointer-events: none; }
.ft-bulb-svg { display: block; width: 100%; height: 100%; overflow: visible; }
.fb-glass { fill: #1b2333; stroke: #b8860b; stroke-width: 2; animation: fbGlass 5s ease-in-out infinite; animation-delay: 1.2s; }
.fb-fil { fill: none; stroke: #475569; stroke-width: 1.8; stroke-linejoin: round; animation: fbFil 5s ease-in-out infinite; animation-delay: 1.2s; }
.fb-base { fill: #64748b; }
.fb-rays line { stroke: #fde047; stroke-width: 3.2; }
.fb-rays { opacity: 0; transform-origin: 20px 18px; animation: fbRays 5s ease-in-out infinite; animation-delay: 1.2s; }
@keyframes fbGlass {
  0%, 50%, 56%, 61%, 92%, 100% { fill: #1b2333; stroke: #b8860b; filter: none; }
  53%, 59% { fill: #fde047; stroke: #facc15; filter: drop-shadow(0 0 6px rgba(253,224,71,.9)); }
  65%, 88% { fill: #fde047; stroke: #fef3c7; filter: drop-shadow(0 0 8px rgba(253,224,71,.95)) drop-shadow(0 0 22px rgba(250,204,21,.6)); }
}
@keyframes fbFil {
  0%, 50%, 56%, 61%, 92%, 100% { stroke: #475569; }
  53%, 59%, 65%, 88% { stroke: #ffffff; }
}
@keyframes fbRays {
  0%, 62%, 92%, 100% { opacity: 0; transform: scale(.7); }
  68%, 88% { opacity: 1; transform: scale(1); }
}
@keyframes ftHalo {
  0%, 62%, 92%, 100% { opacity: 0; transform: translate(-50%, -50%) scale(.4); }
  66%, 88% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}
/* reduced motion: the bulb stays lit, no flicker */
@media (prefers-reduced-motion: reduce) {
  .ft-bulb::after, .fb-glass, .fb-fil, .fb-rays { animation: none; }
  .fb-glass { fill: #fde047; stroke: #fef3c7; } .fb-fil { stroke: #fff; } .fb-rays { opacity: 1; }
}


/* Chief guests: dark steel with a warm spotlight; portraits greyscale until pointed at, a scan line passing */
/* (see-through: the shared Cybertron scene, CybertronWorld, shows behind it; only its own warm spotlight stays) */
.guests-sec { background: transparent; }
.guests-glow { background: radial-gradient(50rem 26rem at 70% 38%, rgba(250,204,21,.08), transparent 70%); }
.guest-name { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; text-transform: uppercase; line-height: .86;
  font-size: clamp(3.2rem, 9vw, 7.5rem); letter-spacing: .005em;
  background: linear-gradient(180deg, #fff7d6 0%, #fde047 35%, #f59e0b 70%, #b45309 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 22px rgba(245,158,11,.25)); }
.guest-name-locked { background: linear-gradient(180deg, #e2e8f0, #64748b); -webkit-background-clip: text; background-clip: text; filter: none; }
.guest-frame { --hc: 22px; position: relative; aspect-ratio: 3 / 4; overflow: hidden; padding: 1.5px;
  background: linear-gradient(135deg, rgba(250,204,21,.8), rgba(34,211,238,.4) 55%, rgba(250,204,21,.55));
  clip-path: polygon(var(--hc) 0, 100% 0, 100% calc(100% - var(--hc)), calc(100% - var(--hc)) 100%, 0 100%, 0 var(--hc)); isolation: isolate; }
.guest-frame::before { content: ''; position: absolute; inset: 1.5px; z-index: -1;
  background: radial-gradient(circle at 50% 35%, #1e293b, #0b1220 60%, #03050b);
  clip-path: polygon(calc(var(--hc) - 1px) 0, 100% 0, 100% calc(100% - var(--hc) + 1px), calc(100% - var(--hc) + 1px) 100%, 0 100%, 0 calc(var(--hc) - 1px)); }
.guest-frame-big { --hc: 30px; }
.guest-ins { position: absolute; left: 50%; top: 42%; width: 70%; transform: translate(-50%, -50%); opacity: .06; pointer-events: none; }
.guest-photo { position: absolute; inset: 1.5px; width: calc(100% - 3px); height: calc(100% - 3px); object-fit: cover; object-position: 50% 20%;
  filter: grayscale(1) contrast(1.08) brightness(.95); transition: filter .6s ease, transform .8s cubic-bezier(.2,.8,.2,1);
  clip-path: inherit; }
.guest-frame:hover .guest-photo, .guest-card:hover .guest-photo { filter: none; transform: scale(1.03); }
.guest-scan { position: absolute; left: 0; right: 0; top: 0; height: 22%; pointer-events: none;
  background: linear-gradient(180deg, transparent, rgba(34,211,238,.12) 70%, rgba(34,211,238,.45) 98%, transparent);
  animation: guestScan 5.5s linear infinite; mix-blend-mode: screen; }
@keyframes guestScan { 0% { transform: translateY(-110%); } 60%, 100% { transform: translateY(560%); } }
.guest-lock { position: absolute; left: 0; right: 0; top: 9%; display: flex; flex-direction: column; align-items: center; gap: .35rem; text-align: center; }
.guest-lock-k { font-family: 'Archivo', sans-serif; font-stretch: 112%; font-weight: 800; font-size: .7rem; letter-spacing: .3em; color: #67e8f9;
  text-shadow: 0 0 10px rgba(34,211,238,.7); padding: .3rem .7rem; border: 1px solid rgba(34,211,238,.45); background: rgba(3,7,18,.75); }
.guest-lock-b { font-family: ui-monospace, monospace; font-size: .8rem; letter-spacing: .25em; color: rgba(250,204,21,.7); animation: guestCipher 1.2s steps(2) infinite; }
@keyframes guestCipher { 50% { opacity: .35; letter-spacing: .4em; } }
.guest-card { position: relative; transition: translate .35s cubic-bezier(.2,.8,.2,1); }
/* One row of guests: cards share the width (10-17rem each, so about six fit across a laptop), and past that the
   row slides sideways with fades and arrows at the edges. Centred while everything fits. */
.guest-rail { position: relative; }
.guest-row { display: flex; gap: 1.25rem; overflow-x: auto; scroll-snap-type: x proximity;
  scrollbar-width: none; overscroll-behavior-x: contain; padding: .5rem .25rem 1rem; margin: -.5rem -.25rem -1rem; }
.guest-row::-webkit-scrollbar { display: none; }
.guest-row > :first-child { margin-left: auto; } .guest-row > :last-child { margin-right: auto; }   /* centred while it fits */
.guest-row > .guest-card { flex: 1 1 0; min-width: 10rem; max-width: 17rem; scroll-snap-align: start; }
.guest-card-name { font-size: clamp(1.15rem, 1.7vw, 1.6rem); }
.guest-card-name-lead { background: linear-gradient(180deg, #fff7d6, #fde047 45%, #f59e0b); -webkit-background-clip: text; background-clip: text; color: transparent; }
.guest-card-lead .guest-frame { background: linear-gradient(135deg, #fde047, #f59e0b 50%, #fde047); box-shadow: 0 0 30px rgba(250,204,21,.25); }
.guest-arrow { position: absolute; top: 38%; z-index: 3; width: 2.75rem; height: 2.75rem; display: grid; place-items: center; color: #fde047;
  background: rgba(3,5,11,.85); border: 1px solid rgba(250,204,21,.5); transform: translateY(-50%) rotate(45deg); transition: background .2s ease; }
.guest-arrow > * { transform: rotate(-45deg); }
.guest-arrow:hover { background: rgba(250,204,21,.15); }
.guest-arrow-l { left: -.5rem; } .guest-arrow-r { right: -.5rem; }
.guest-card:hover { translate: 0 -6px; }
/* name block pinned inside the bottom of the frame, so a long or two-line name never spills out below it */
.guest-card-text { position: absolute; left: 0; right: 0; bottom: 0; padding: 0 1.25rem 1.4rem; z-index: 1; pointer-events: none; }
.guest-card .guest-frame::after { content: ''; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(180deg, transparent 35%, rgba(3,5,11,.8) 62%, #03050b 88%); }
@media (prefers-reduced-motion: reduce) { .guest-scan, .guest-lock-b { animation: none; } .guest-photo, .guest-card { transition: none; } }

/* Sponsors: tier name huge on the left, logos on chamfered white plates on the right; a convoy of logos below */
.sponsors-sec { background: transparent; }
.sponsors-glow { background: radial-gradient(46rem 24rem at 30% 28%, rgba(34,211,238,.07), transparent 70%); }
/* compact tier cards (a small label, a number, the logo plates) */
.sp-cards { display: flex; flex-wrap: wrap; justify-content: center; gap: .75rem; }
.sp-card { --hc: 12px; position: relative; min-width: 10.5rem; padding: .75rem .9rem .85rem;
  background: linear-gradient(180deg, rgba(15,23,42,.75), rgba(3,7,18,.75)); box-shadow: inset 0 0 0 1px rgba(250,204,21,.22);
  clip-path: polygon(var(--hc) 0, 100% 0, 100% calc(100% - var(--hc)), calc(100% - var(--hc)) 100%, 0 100%, 0 var(--hc)); }
.sp-card-num { position: absolute; top: .6rem; right: .85rem; font-family: ui-monospace, monospace; font-size: .68rem; font-weight: 700; color: #475569; letter-spacing: .1em; }
.sp-card-tier { text-align: center; font-family: 'Archivo', sans-serif; font-stretch: 112%; font-weight: 800; font-size: .62rem; letter-spacing: .22em;
  text-transform: uppercase; color: #67e8f9; text-shadow: 0 0 10px rgba(34,211,238,.35); padding: 0 1.2rem; }
.sp-card-logos { margin-top: .6rem; display: flex; flex-wrap: wrap; justify-content: center; gap: .6rem; }
.sp-card .sp-item { width: 8rem; gap: .4rem; }
.sp-card .sp-plate { --k: 9px; aspect-ratio: 16 / 9; padding: .45rem .65rem; }
.sp-card .sp-cap { font-size: .55rem; letter-spacing: .14em; }
.sp-card-open { min-width: 10.5rem; border: 0; box-shadow: inset 0 0 0 1px rgba(34,211,238,.3); }
/* phones: two cards side by side; a tier with several logos takes the full row and lays them out three across */
@media (max-width: 639px) {
  .sp-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem; }
  .sp-card, .sp-card-open { min-width: 0; padding: .65rem .6rem .7rem; }
  .sp-card-num { top: .45rem; right: .55rem; font-size: .55rem; }
  .sp-card-tier { font-size: .52rem; letter-spacing: .14em; padding: 0 .9rem; }
  .sp-card .sp-item { width: 100%; }
  .sp-card-multi { grid-column: 1 / -1; }
  .sp-card-multi .sp-card-logos { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .sp-card-open .sp-slot { font-size: 1rem !important; }
}
/* the register popup's ID badge: the insignia on a chamfered plate */
.reg-badge { --hc: 10px; width: 4rem; height: 4rem; margin: 0 auto; display: grid; place-items: center; padding: 2px;
  background: linear-gradient(135deg, #fde047, #f59e0b 55%, #fde047);
  clip-path: polygon(var(--hc) 0, 100% 0, 100% calc(100% - var(--hc)), calc(100% - var(--hc)) 100%, 0 100%, 0 var(--hc)); }
.reg-badge > span { width: 100%; height: 100%; display: grid; place-items: center; background: radial-gradient(circle at 50% 40%, #13295c, #050913 75%);
  clip-path: polygon(calc(var(--hc) - 1px) 0, 100% 0, 100% calc(100% - var(--hc) + 1px), calc(100% - var(--hc) + 1px) 100%, 0 100%, 0 calc(var(--hc) - 1px)); }
.reg-badge img { width: 70%; height: auto; filter: drop-shadow(0 0 8px rgba(250,204,21,.45)); }
.sp-tier { display: grid; gap: 1.25rem; padding: 2rem 0; border-top: 1px solid rgba(51,65,85,.6); }
.sp-tier:last-child { border-bottom: 1px solid rgba(51,65,85,.6); }
@media (min-width: 1024px) { .sp-tier { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 2.5rem; align-items: center; } }
.sp-tier-num { font-family: ui-monospace, monospace; font-size: .8rem; font-weight: 700; color: #fbbf24; letter-spacing: .1em; }
.sp-tier-name { margin-top: .35rem; font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; text-transform: uppercase; line-height: .9;
  font-size: clamp(2.6rem, 6vw, 4.6rem); color: #f1f5f9; letter-spacing: .01em; }
.sp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr)); gap: 1rem; }
.sp-grid-lead { grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); }
.sp-item { display: flex; flex-direction: column; gap: .55rem; transition: translate .3s cubic-bezier(.2,.8,.2,1); }
a.sp-item:hover, .sp-item:hover { translate: 0 -4px; }
.sp-plate { --k: 12px; position: relative; display: flex; align-items: center; justify-content: center; aspect-ratio: 16 / 9; padding: 1rem 1.25rem;
  background: linear-gradient(180deg, #ffffff, #e2e8f0);
  clip-path: polygon(var(--k) 0, 100% 0, 100% calc(100% - var(--k)), calc(100% - var(--k)) 100%, 0 100%, 0 var(--k));
  box-shadow: inset 0 -3px 0 rgba(250,204,21,.85); transition: box-shadow .3s ease, filter .3s ease; }
.sp-plate-dark { background: radial-gradient(ellipse 80% 70% at 50% 40%, #13295c 0%, #0a1838 60%, #060f26 100%); }
.sp-item:hover .sp-plate { box-shadow: inset 0 -3px 0 #fde047, inset 0 0 0 2px rgba(250,204,21,.7); filter: drop-shadow(0 0 14px rgba(250,204,21,.35)); }
.sp-plate img { max-width: 100%; max-height: 100%; object-fit: contain; }
.sp-grid-lead .sp-plate { aspect-ratio: 2 / 1; padding: 1.25rem 2rem; }
.sp-plate-name { font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 900; font-size: 1.4rem; text-transform: uppercase; color: #0f172a; text-align: center; }
.sp-cap { font-family: ui-monospace, monospace; font-size: .68rem; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; color: #94a3b8; text-align: center; }
.sp-open { --hc: 16px; padding: 1.4rem 1.5rem; border: 1px dashed rgba(34,211,238,.4); background: rgba(15,23,42,.5);
  clip-path: polygon(var(--hc) 0, 100% 0, 100% calc(100% - var(--hc)), calc(100% - var(--hc)) 100%, 0 100%, 0 var(--hc)); }
.sp-convoy { position: relative; margin-top: 1rem; padding: 1.1rem 0; overflow: hidden;
  border-top: 1px solid rgba(250,204,21,.25); border-bottom: 1px solid rgba(250,204,21,.25); background: rgba(15,23,42,.55);
  mask-image: linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent); -webkit-mask-image: linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent); }
.sp-convoy-track { display: flex; gap: 1rem; width: max-content; animation: spConvoy calc(var(--n) * 3.2s) linear infinite; }
.sp-convoy:hover .sp-convoy-track { animation-play-state: paused; }
@keyframes spConvoy { to { transform: translateX(-50%); } }
.sp-convoy-item { --k: 8px; display: flex; align-items: center; justify-content: center; width: 10rem; height: 4.5rem; padding: .6rem 1rem; background: #f8fafc;
  clip-path: polygon(var(--k) 0, 100% 0, 100% calc(100% - var(--k)), calc(100% - var(--k)) 100%, 0 100%, 0 var(--k)); }
.sp-convoy-item img { max-width: 100%; max-height: 100%; object-fit: contain; }
@media (prefers-reduced-motion: reduce) { .sp-convoy-track { animation: none; } .sp-item, .sp-plate { transition: none; } }

/* ---------------------------- Phones ---------------------------- */
/* Phone home screen: a full-height column (header 5rem and the bottom bar above and below it): the name at
   the top, an open window in the middle where the 3D bots stand, the buttons and countdown at the bottom */
@media (max-width: 639px) {
  .hero-col { display: flex; flex-direction: column; min-height: calc(100svh - 5rem - 4.75rem - 1.5rem - env(safe-area-inset-bottom, 0px)); }
  .hero-window { flex: 1 1 auto; min-height: 9rem; margin: 0 !important; }
  .hero-col .kpr-bold { height: clamp(2.3rem, 6.5vh, 3.2rem) !important; }
}
/* Short phones (iPhone SE, small Androids): tighter gaps, a smaller window and countdown, so the swipe cue
   stays above the bottom bar */
@media (max-width: 639px) and (max-height: 700px) {
  .hero-col { padding-bottom: .25rem; }
  .hero-col > * + * { margin-top: .5rem !important; }
  .hero-window { min-height: 6.5rem; }
  .hero-col .pt-4 { padding-top: .5rem; }
  .hero-col .mt-3 { margin-top: .35rem; }
  .swipe-cue .hud-lbl { font-size: 9px; }
}
/* Swipe-up cue on the phone home screen */
.swipe-cue { opacity: .9; }
.swipe-cue svg { animation: swipeCue 1.6s ease-in-out infinite; }
@keyframes swipeCue { 0%, 100% { transform: rotate(-90deg) translateX(0); } 50% { transform: rotate(-90deg) translateX(5px); } }
@media (prefers-reduced-motion: reduce) { .swipe-cue svg { animation: none; } }
@media (max-width: 1023px) {
  /* Leader pages: the 3D robot stays behind the page, so the story, buttons and arena intel get a dark backdrop */
  .leader-mob-panel { margin: 0 -1rem; padding: 2.5rem 1rem 1rem;
    background: linear-gradient(180deg, rgba(3,5,11,0) 0, rgba(3,5,11,.86) 2.5rem, rgba(3,5,11,.92) 100%); }
  .leader-mob-cont { margin-top: -2rem; padding-top: 1rem; background: rgba(3,5,11,.92);
    /* runs on through the stage's bottom padding, so no strip of the 3D robot shows between this and the briefing */
    padding-bottom: 1rem; margin-bottom: -1rem; }
  .brief-sec.brief-sec { background: linear-gradient(180deg, rgba(3,5,11,.92), #03050b 12rem); }
}
@media (max-width: 767px) {
  /* Passes: a side-swipe carousel instead of four tall cards stacked */
  .pass-deck.pass-deck { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: .9rem; margin: 0 -1rem; padding: .25rem 1rem 1rem;
    scrollbar-width: none; overscroll-behavior-x: contain; }
  .pass-deck.pass-deck::-webkit-scrollbar { display: none; }
  .pass-deck.pass-deck > * { flex: 0 0 86%; scroll-snap-align: center; }
}
@media (max-width: 639px) {
  /* 16px text in form fields: iPhones zoom the page in on anything smaller */
  input:not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea { font-size: 16px !important; }
  /* Chief guests: the row swipes, a card and a half showing so the next one peeks in */
  .guest-row { margin: -.5rem -1rem -1rem; padding: .5rem 1rem 1rem; gap: .9rem; scroll-snap-type: x mandatory; scroll-padding: 0 1rem; }
  .guest-row > .guest-card { flex: 0 0 44%; min-width: 0; max-width: none; }
  .guest-arrow { display: none; }
  .guest-card-text { padding: 0 .7rem .9rem; }
  .guest-card .hud-lbl { font-size: .58rem; letter-spacing: .1em; }
  .guest-card .guest-lock-k { font-size: .5rem; letter-spacing: .16em; padding: .25rem .45rem; }
  .guest-card .guest-lock-b { font-size: .65rem; }
}

.brief-fact { flex: 1 1 8.5rem; min-width: 0; }
.brief-fact-wide { flex-basis: 13rem; }

/* Leader page: arena intel (right of the robot): reactor dial + event plates, no box around it */
.intel { position: relative; padding: 1rem 0; }
.intel-dial { position: relative; width: min(15rem, 70vw); aspect-ratio: 1; margin: .9rem auto 0; }
.intel-dial::before { content: ''; position: absolute; inset: 14%; border-radius: 50%;
  background: radial-gradient(circle, rgba(15,23,42,.92) 0 58%, rgba(15,23,42,.55) 70%, transparent 72%); }
.intel-dial::after { content: ''; position: absolute; inset: -6%; border-radius: 50%; pointer-events: none;
  background: radial-gradient(circle, rgba(250,204,21,.10), transparent 65%); }
.intel-dial > div { z-index: 1; }
.intel-ticks { transform-origin: 110px 110px; animation: intelSpin 60s linear infinite; }
.intel-inner { transform-origin: 110px 110px; animation: intelSpin 30s linear infinite reverse; }
@keyframes intelSpin { to { transform: rotate(360deg); } }
.intel-arc { opacity: .3; transition: opacity .25s ease, stroke-width .25s ease, filter .25s ease; }
.intel-arc.is-lit { opacity: 1; filter: drop-shadow(0 0 6px var(--ac)); }
.intel-core { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; line-height: 1; color: #fff; font-size: 2.6rem; margin: .2rem 0 .25rem;
  text-shadow: 0 0 18px rgba(250,204,21,.35); }
.intel-core-sm { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; line-height: 1; color: #fff; font-size: 2.1rem; margin: .2rem 0 .25rem; }
.intel-day-h { display: flex; align-items: center; gap: .5rem; font-family: 'Archivo', sans-serif; font-stretch: 112%; font-weight: 800; font-size: .66rem;
  letter-spacing: .18em; text-transform: uppercase; color: var(--ac); }
.intel-day-h i { width: 14px; height: 3px; background: var(--ac); box-shadow: 0 0 6px var(--ac); }
.intel-plate { position: relative; width: 100%; display: flex; align-items: center; gap: .6rem; padding: .62rem .8rem .62rem 1rem; text-align: left;
  background: linear-gradient(90deg, rgba(15,23,42,.92), rgba(15,23,42,.6)); border: 1px solid rgba(51,65,85,.8);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
  transition: translate .2s ease, border-color .2s ease, background .2s ease; }
.intel-plate::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--ac); box-shadow: 0 0 8px var(--ac); }
.intel-plate-name { flex: 1; min-width: 0; font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 800; text-transform: uppercase;
  font-size: 1.05rem; line-height: 1.1; color: #e2e8f0; transition: color .2s ease; }
.intel-plate-go { color: #64748b; transition: color .2s ease, translate .2s ease; }
.intel-plate:hover, .intel-plate.is-hot, .intel-plate:focus-visible { translate: -4px 0; border-color: color-mix(in srgb, var(--ac) 60%, transparent);
  background: linear-gradient(90deg, color-mix(in srgb, var(--ac) 14%, #0f172a), rgba(15,23,42,.75)); }
.intel-plate:hover .intel-plate-name, .intel-plate.is-hot .intel-plate-name { color: #fff; }
.intel-plate:hover .intel-plate-go, .intel-plate.is-hot .intel-plate-go { color: var(--ac); translate: 3px 0; }
@media (prefers-reduced-motion: reduce) { .intel-ticks, .intel-inner { animation: none; } .intel-plate, .intel-arc { transition: none; } }

/* Leader page: the briefing scrolls up over the arena on a dark backdrop; tabs pick the event */
.brief-sec { background: linear-gradient(180deg, rgba(3,5,11,0) 0, rgba(3,5,11,.88) 7rem, #03050b 16rem); }
.brief-hint { opacity: .85; transition: opacity .2s ease; }
.brief-hint:hover { opacity: 1; }
.brief-hint svg { animation: briefHint 1.6s ease-in-out infinite; }
@keyframes briefHint { 0%, 100% { transform: rotate(90deg) translateX(-2px); } 50% { transform: rotate(90deg) translateX(4px); } }
.brief-tab { cursor: pointer; transition: translate .25s ease, filter .25s ease; opacity: .78; }
.brief-tab:hover { translate: 0 -3px; opacity: 1; }
.brief-tab.is-on { opacity: 1; background: linear-gradient(135deg, var(--c), rgba(34,211,238,.6) 55%, var(--c)); }
.brief-tab.is-on .hud-box-in { background: linear-gradient(180deg, color-mix(in srgb, var(--c) 16%, #0f172a), rgba(3,7,18,.97)); }
.brief-tab-title { font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 900; text-transform: uppercase; font-size: 1.15rem; line-height: 1.05; color: #e2e8f0; }
.brief-tab.is-on .brief-tab-title { color: #fff; }
.brief-card { animation: briefIn .45s cubic-bezier(.2,.8,.2,1) both; }
@keyframes briefIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .brief-hint svg, .brief-card { animation: none; } .brief-tab { transition: none; } }

@keyframes heroIn { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
.hero-in { animation: heroIn .8s cubic-bezier(.2,.8,.2,1) both; }
@keyframes hudIn {
  0% { opacity: 0; transform: translateY(16px) scale(.97); }
  12% { opacity: 1; transform: none; }
  85% { opacity: 1; transform: none; }
  100% { opacity: 0; transform: translateY(-8px); }
}
.hud-in { animation: hudIn 4.4s ease both; }
@keyframes hudBar { from { width: 0%; } to { width: 100%; } }
.hud-bar { animation: hudBar 3.5s cubic-bezier(.4,0,.2,1) both; }
@keyframes hudFlash { 0%, 76% { opacity: 0; } 80% { opacity: 1; } 100% { opacity: 0; } }
.hud-flash { animation: hudFlash 4.4s ease-out both; }

/* On landscape screens these panels live in the 3D scene as floor stands instead. */
@media (min-width: 768px) and (min-aspect-ratio: 6/5) { .hud-flat { display: none !important; } }
.kpr-bold { filter: drop-shadow(0 2px 3px rgba(0,0,0,0.9)) drop-shadow(0 0 16px rgba(2,6,23,0.85)); }

/* HUD panels slide/fade in and a thin scan-line travels down them. */
@keyframes hudPanelIn { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
.hud-panel-in { animation: hudPanelIn .7s cubic-bezier(.2,.8,.2,1) both; }
@keyframes hudScan { 0% { transform: translateY(-100%); opacity: 0; } 12% { opacity: .8; } 88% { opacity: .8; } 100% { transform: translateY(1100%); opacity: 0; } }
.hud-scan { animation: hudScan 4.5s linear infinite; }

/* ---------- Entry screen: midnight stage, perspective grid, light beams, motes ---------- */
.gate-bg {
  background:
    radial-gradient(ellipse 60% 48% at 50% 40%, rgba(37,99,235,.22), transparent 70%),
    radial-gradient(ellipse 90% 60% at 50% 105%, rgba(250,204,21,.08), transparent 62%),
    linear-gradient(180deg, #01030a 0%, #040a1c 52%, #01030a 100%);
}
.gate-grid {
  position: absolute; left: -40%; right: -40%; bottom: 0; height: 46%; overflow: hidden;
  transform: perspective(480px) rotateX(64deg); transform-origin: 50% 100%;
  -webkit-mask-image: linear-gradient(to top, #000 0%, rgba(0,0,0,.55) 45%, transparent 92%);
          mask-image: linear-gradient(to top, #000 0%, rgba(0,0,0,.55) 45%, transparent 92%);
}
.gate-grid::before {
  content: ''; position: absolute; left: 0; right: 0; top: -72px; bottom: 0;
  background-image:
    linear-gradient(rgba(96,165,250,.20) 1px, transparent 1px),
    linear-gradient(90deg, rgba(96,165,250,.20) 1px, transparent 1px);
  background-size: 72px 72px;
  animation: gateGrid 7s linear infinite; will-change: transform;
}
@keyframes gateGrid { to { transform: translateY(72px); } }
.gate-beam {
  position: absolute; top: -25%; width: 34vw; height: 130%;
  background: linear-gradient(180deg, rgba(147,197,253,.13), rgba(147,197,253,0) 72%);
  transform-origin: 50% 0; animation: gateBeam 11s ease-in-out infinite alternate;
}
@keyframes gateBeam { from { transform: rotate(var(--r0)); } to { transform: rotate(var(--r1)); } }
.gate-mote {
  position: absolute; bottom: -12px; border-radius: 9999px;
  animation: gateMote linear infinite; will-change: transform, opacity;
}
@keyframes gateMote {
  0% { transform: translateY(0); opacity: 0; }
  12% { opacity: .9; }
  80% { opacity: .5; }
  100% { transform: translateY(-78vh); opacity: 0; }
}

/* Emblem: cool rim halo, slow HUD rings and a metallic light sweep masked to the logo. */
.gate-halo { background: radial-gradient(circle, rgba(96,165,250,.30) 0%, rgba(30,64,175,.12) 42%, transparent 68%); }
.gate-ring { animation: gateSpin 40s linear infinite; }
.gate-ring-rev { animation: gateSpin 60s linear infinite reverse; }
@keyframes gateSpin { to { transform: rotate(360deg); } }
.gate-logo {
  filter: drop-shadow(0 0 1px rgba(226,232,240,.55)) drop-shadow(0 0 14px rgba(148,197,255,.25)) drop-shadow(0 22px 30px rgba(0,0,0,.85)) brightness(1.12) contrast(1.08);
}
.gate-sheen {
  overflow: hidden;
  -webkit-mask: url(${BASE}assets/logo-hd.webp) center / contain no-repeat;
          mask: url(${BASE}assets/logo-hd.webp) center / contain no-repeat;
}
/* The light band slides with transform (compositor only) instead of repainting background-position. */
.gate-sheen::before {
  content: ''; position: absolute; top: 0; bottom: 0; left: -100%; width: 100%;
  background: linear-gradient(105deg, transparent 20%, rgba(255,255,255,.62) 50%, transparent 80%);
  animation: gateSheen 6s ease-in-out 1s infinite; will-change: transform;
}
@keyframes gateSheen { 0% { transform: translateX(0); } 28%, 100% { transform: translateX(200%); } }

/* Brand type: brushed-silver OPTIMUS, Transformers-yellow '27 (shared with the home hero). */
.metal-text {
  background: linear-gradient(180deg, #ffffff 0%, #eef2f7 38%, #9aa6b8 52%, #e2e8f0 70%, #ffffff 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 2px 0 rgba(0,0,0,.55)) drop-shadow(0 0 22px rgba(148,197,255,.18));
}
/* '27 in the section titles' gold-to-orange (the same gradient as KEY DATES, CONTACT THE ORGANISERS ...) */
.yr-text {
  background: linear-gradient(180deg, #fde68a 0%, #f59e0b 55%, #ea580c 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 2px 0 rgba(0,0,0,.55)) drop-shadow(0 0 20px rgba(245,158,11,.3)); }
.gold-text {
  background: linear-gradient(180deg, #fff8c4 0%, #fde047 34%, #facc15 56%, #f59e0b 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 2px 0 rgba(0,0,0,.55)) drop-shadow(0 0 20px rgba(250,204,21,.35));
}

/* ENTER = the insignia itself: lifts and brightens on hover, clear focus ring. */
.gate-emblem { transition: transform .25s ease, filter .25s ease; border-radius: 9999px; }
.gate-emblem:hover { transform: scale(1.06); filter: brightness(1.15); }
.gate-emblem:active { transform: scale(.97); }
.gate-emblem:focus-visible { outline: 3px solid #e0f2fe; outline-offset: 10px; }
.gate-emblem:hover .gate-halo { opacity: 1; }
.gate-halo { opacity: .8; transition: opacity .25s ease; }

/* Staggered reveal of the entry content. */
@keyframes gateRise { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: none; } }
.gate-rise { animation: gateRise .8s cubic-bezier(.2,.8,.2,1) both; }
@keyframes emblemIn { from { opacity: 0; transform: scale(.9); filter: brightness(1.5) blur(4px); } to { opacity: 1; transform: none; filter: none; } }
.emblem-in { animation: emblemIn .6s cubic-bezier(.2,.8,.2,1) both; }
/* Hold every reveal at its first frame until the insignia is decoded, so logo and title start together. */
.gate-hold .gate-rise, .gate-hold .emblem-in { animation-play-state: paused; }

/* ENTER sequence (~2.3s, transform + opacity only so it stays on the compositor):
   text fades; the insignia flies to centre and grows broad; it dissolves into a large
   OPTIMUS '27 title; the title swells and fades as the backdrop opens onto the site. */
.gate-leave { pointer-events: none; }
@keyframes gateFadeOut { to { opacity: 0; transform: translateY(-10px); } }
.gate-leave .gate-fade { animation: gateFadeOut .3s ease forwards !important; }
@keyframes gateFadeQuick { to { opacity: 0; } }
/* the insignia + its rings just fade out — the OPTIMUS '27 title is the hero of the transition */
.gate-leave .gate-emblem, .gate-leave .gate-halo, .gate-leave .gate-ring, .gate-leave .gate-ring-rev, .gate-leave .gate-sheen {
  animation: gateFadeQuick .3s ease forwards !important;
}
/* OPTIMUS '27 flies in and lands on the home hero title (driven by JS FLIP in enterSite). */
.gate-title-burst .opt-word { will-change: transform, opacity; }
@keyframes gateBgOut { to { opacity: 0; } }
/* backdrop holds dark through the short title beat, then fades as the title flies to its slot */
.gate-leave .gate-stage { animation: gateBgOut .9s ease .5s forwards; }
/* Hero fades in by opacity only (no scale) so its title holds still for the landing. */
@keyframes sceneIn { from { opacity: 0; } to { opacity: 1; } }
.scene-in { animation: sceneIn .7s ease .1s both; }
@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
.fade-in { animation: fadeIn .7s ease .25s both; }

/* ---------- Prize-pool section (transparent: the 3D robot scene shows through) ---------- */
.prize-sec { background: #03050b; }
/* Prize vault backdrop */
/* "Choose your leader" label */
.lead-label { font-family: 'Archivo', sans-serif; font-weight: 800; font-stretch: 125%; text-transform: uppercase; letter-spacing: .32em;
  background: linear-gradient(90deg, #fde68a, #facc15 50%, #f59e0b); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 10px rgba(250,204,21,.35)); }
.lead-hatch-r { transform: scaleX(-1); }
/* My Pass sits on the live arena: a soft dark pool behind its heading, and the label on a dark chamfered plate */
.mp-head::before { content: ''; position: absolute; inset: -2.5rem -3rem; z-index: -1; pointer-events: none;
  background: radial-gradient(ellipse 60% 62% at 50% 50%, rgba(3,5,11,.82), rgba(3,5,11,.55) 55%, transparent 78%); }
.mp-plate { padding: .55rem 1.1rem; background: rgba(3,5,11,.88); box-shadow: inset 0 0 0 1px rgba(250,204,21,.28);
  -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); }
/* header navigation: the bold wide Archivo of the section labels and the hero date line */
.nav-type { font-family: 'Archivo', sans-serif; font-weight: 800; font-stretch: 115%; }
/* section number in front of a section's label (01 · THE LEADERS) */
.sec-n { margin-right: .9em; padding-right: .9em; border-right: 1px solid rgba(250,204,21,.45); }
/* section titles: the fest's condensed gold type, the same on every section (the timeline's .tl-big is its larger sibling) */
.sec-title { margin-top: .55rem; font-family: 'Archivo', sans-serif; font-weight: 900; font-stretch: 62%; text-transform: uppercase;
  font-size: clamp(2.5rem, 6.4vw, 4.6rem); line-height: .92; letter-spacing: .01em;
  background: linear-gradient(180deg, #fde68a 0%, #f59e0b 55%, #ea580c 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }

/* Hazard-tape ticker under the techno-fest headline: the key facts scroll by on a slanted gold-and-black tape */
/* The strip the tape lies in: tall enough for the slant at any screen width (no part of the tape is ever covered or
   cut), clipped only at the screen's left and right edges, above the sections around it. */
.tape-wrap { position: relative; z-index: 20; overflow: hidden; padding: 2.25rem 0; margin: -.5rem 0;
  background: #03050b; }   /* the same dark as the sections either side: the 3D arena never shows through */
.tape { position: relative; width: 104%; margin-left: -2%; transform: rotate(-1.1deg); overflow: hidden;
  background: linear-gradient(180deg, #fde047, #facc15 55%, #f59e0b); box-shadow: 0 10px 30px -10px rgba(250,204,21,.45);
  border-top: 5px solid transparent; border-bottom: 5px solid transparent;
  border-image: repeating-linear-gradient(-45deg, #0b0f17 0 10px, #facc15 10px 20px) 5; }
.tape-run { display: flex; width: max-content; animation: tapeRun 38s linear infinite; will-change: transform; }
.tape-run span { display: inline-flex; align-items: center; gap: 1.1rem; padding: .7rem 0 .65rem 1.1rem; white-space: nowrap;
  font-family: 'Archivo', sans-serif; font-weight: 900; font-stretch: 70%; font-size: clamp(1rem, 1.6vw, 1.35rem); letter-spacing: .06em;
  text-transform: uppercase; color: #0b0f17; }
.tape-run span::after { content: ''; width: .55rem; height: .55rem; background: #0b0f17; transform: rotate(45deg); }
@keyframes tapeRun { to { transform: translateX(-50%); } }
@media (prefers-reduced-motion: reduce) { .tape-run { animation: none; } }

/* How to join: four numbered steps */
.join-step { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 1.1rem; align-items: start; padding: 1.1rem 0; }
.join-step + .join-step { border-top: 1px solid rgba(51,65,85,.6); }
.join-n { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; font-size: 2.6rem; line-height: .85;
  background: linear-gradient(180deg, #fde047 0%, #fbbf24 45%, #f97316 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.join-t { font-family: 'Archivo', sans-serif; font-weight: 800; font-stretch: 85%; font-size: 1.2rem; color: #f8fafc; }
.join-d { margin-top: .25rem; color: #94a3b8; font-size: .92rem; line-height: 1.6; }
/* Leader cards: lift, light sweep and corner brackets on hover (transform / opacity only) */
.leader-card { transition: transform .4s cubic-bezier(.2,.8,.2,1), border-color .3s ease, box-shadow .3s ease; }
.leader-card:hover { transform: translateY(-6px) scale(1.012); }
.lc-sweep { position: absolute; inset: 0; overflow: hidden; pointer-events: none; border-radius: inherit; }
.lc-sweep::before { content: ''; position: absolute; top: -10%; bottom: -10%; left: 0; width: 35%;
  background: linear-gradient(100deg, transparent, color-mix(in srgb, var(--c) 22%, transparent), rgba(255,255,255,.10), transparent);
  transform: translateX(-130%) skewX(-18deg); transition: transform .9s cubic-bezier(.3,.7,.2,1); }
.leader-card:hover .lc-sweep::before { transform: translateX(330%) skewX(-18deg); }
.lc-corner { position: absolute; width: 26px; height: 26px; pointer-events: none; border-color: var(--c); opacity: 0;
  transition: opacity .3s ease, transform .35s cubic-bezier(.2,.8,.2,1); }
.lc-tl { top: 12px; left: 12px; border-top: 2px solid; border-left: 2px solid; border-color: var(--c); transform: translate(8px, 8px); }
.lc-tr { top: 12px; right: 12px; border-top: 2px solid; border-right: 2px solid; border-color: var(--c); transform: translate(-8px, 8px); }
.lc-bl { bottom: 12px; left: 12px; border-bottom: 2px solid; border-left: 2px solid; border-color: var(--c); transform: translate(8px, -8px); }
.lc-br { bottom: 12px; right: 12px; border-bottom: 2px solid; border-right: 2px solid; border-color: var(--c); transform: translate(-8px, -8px); }
.leader-card:hover .lc-corner { opacity: 1; transform: none; }
.lc-num { display: inline-block; transition: transform .35s cubic-bezier(.2,.8,.2,1); }
.leader-card:hover .lc-num { transform: translateY(-3px) scale(1.15); }
@media (prefers-reduced-motion: reduce) { .leader-card, .lc-sweep::before, .lc-corner, .lc-num { transition: none; } }

/* Pass deck: Cybertronian access keys. Laptops+: one overlapping row, the active key rises out
   of the deck while the rest sit tilted back and dimmed. Below lg: a plain grid. */
.cert-grid { opacity: .9;
  background-image:
    linear-gradient(rgba(34,211,238,.07) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,.07) 1px, transparent 1px),
    linear-gradient(rgba(34,211,238,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,.035) 1px, transparent 1px);
  background-size: 96px 96px, 96px 96px, 24px 24px, 24px 24px;
  -webkit-mask-image: radial-gradient(ellipse 70% 65% at 50% 45%, #000 30%, transparent 80%); mask-image: radial-gradient(ellipse 70% 65% at 50% 45%, #000 30%, transparent 80%); }
.cert-beam { transform: translateX(-50%); clip-path: polygon(44% 100%, 56% 100%, 92% 0, 8% 0);
  background: linear-gradient(0deg, rgba(34,211,238,.20), rgba(34,211,238,.06) 55%, transparent); }
/* The certificate sheet: notched 1px cyan-to-gold border (outer layer) around a dark glass plate */
.cert-plate { padding: 1px; clip-path: polygon(26px 0, calc(100% - 26px) 0, 100% 26px, 100% calc(100% - 26px), calc(100% - 26px) 100%, 26px 100%, 0 calc(100% - 26px), 0 26px);
  background: linear-gradient(135deg, rgba(34,211,238,.85), rgba(250,204,21,.55) 50%, rgba(34,211,238,.85));
  transform-origin: 50% 50%; animation: certUnfold .55s cubic-bezier(.65,0,.25,1) both; }
.cert-plate-in { clip-path: polygon(25px 0, calc(100% - 25px) 0, 100% 25px, 100% calc(100% - 25px), calc(100% - 25px) 100%, 25px 100%, 0 calc(100% - 25px), 0 25px);
  background:
    radial-gradient(ellipse 70% 55% at 50% 30%, rgba(34,211,238,.10), transparent 70%),
    linear-gradient(180deg, rgba(8,20,40,.94), rgba(3,8,20,.96)); }
.cert-plate-in::before { content: ''; position: absolute; inset: 22px; border: 1px dashed rgba(34,211,238,.28); pointer-events: none; }
/* Unfold: a bright line opens out from the centre, then the sheet opens up and down */
/* (transform / opacity only: an animated filter would repaint the whole sheet every frame) */
@keyframes certUnfold {
  0% { transform: scale(.02, .006); opacity: 0; }
  12% { opacity: 1; }
  48% { transform: scale(1, .006); }
  100% { transform: scale(1, 1); }
}
.cert-in { animation: certIn .6s cubic-bezier(.2,.8,.2,1) both; }
@keyframes certIn { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
.cert-scan { position: absolute; left: 0; right: 0; top: 0; height: 22%; pointer-events: none;
  background: linear-gradient(180deg, transparent, rgba(34,211,238,.05) 70%, rgba(165,243,252,.16) 100%);
  border-bottom: 1px solid rgba(165,243,252,.3); animation: certScan 5s cubic-bezier(.45,0,.55,1) .7s infinite both; will-change: transform; }
@keyframes certScan { 0% { transform: translateY(-100%); opacity: 0; } 10% { opacity: 1; } 90% { opacity: 1; } 100% { transform: translateY(460%); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .cert-plate, .cert-in, .cert-scan { animation: none; } }
.cert-corner::after { content: ''; position: absolute; inset: 7px; border: inherit; border-color: rgba(34,211,238,.18); }
.pass-deck { position: relative; display: grid; grid-template-columns: 1fr; grid-auto-rows: 1fr; gap: 1.25rem; }   /* every pass the same height */
/* Each pass hangs on a lanyard (in its colour) with a steel clip; on phones / tablets from its own short bar */
.pass-slot { --c: #f5c518; --strap: 3rem; position: relative; min-width: 0; display: flex; flex-direction: column; padding-top: var(--strap); }
.pass-slot > .pass-card { flex: 1; }
.pass-slot::before { content: ''; position: absolute; top: 0; left: 18%; right: 18%; height: 9px; border-radius: 5px;
  background: linear-gradient(180deg, #cbd5e1, #64748b 45%, #1e293b); box-shadow: 0 3px 8px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.5); }
.pass-strap { position: absolute; z-index: 1; top: 2px; left: 50%; width: 16px; height: calc(var(--strap) + 4px); transform: translateX(-50%);
  background: repeating-linear-gradient(180deg, var(--c) 0 6px, color-mix(in srgb, var(--c) 55%, #000) 6px 8px);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 12px), 50% 100%, 0 calc(100% - 12px)); box-shadow: 0 0 10px color-mix(in srgb, var(--c) 40%, transparent); }
.pass-strap b { position: absolute; left: 50%; bottom: 10px; width: 22px; height: 12px; transform: translateX(-50%); border-radius: 3px;
  background: linear-gradient(180deg, #f1f5f9, #94a3b8 60%, #475569); box-shadow: 0 1px 3px rgba(0,0,0,.6); }
.pass-rail { display: none; }
@media (min-width: 768px) { .pass-deck { grid-template-columns: 1fr 1fr; } }
/* the pass colour (--c) is set on its hanger (.pass-slot) and inherited by the card and the strap */
.pass-card { position: relative; min-width: 0; cursor: pointer; padding: 1px;
  background: linear-gradient(160deg, var(--c), color-mix(in srgb, var(--c) 18%, transparent) 45%, color-mix(in srgb, var(--c) 45%, transparent));
  clip-path: polygon(0 0, calc(100% - 22px) 0, 100% 22px, 100% 100%, 22px 100%, 0 calc(100% - 22px));
  transition: transform .45s cubic-bezier(.2,.8,.2,1), filter .35s ease; }
.pass-in { position: relative; height: 100%; display: flex; flex-direction: column; overflow: hidden;
  background: linear-gradient(180deg, rgba(13,19,34,.97), rgba(3,7,16,.98));
  clip-path: polygon(0 0, calc(100% - 21px) 0, 100% 21px, 100% 100%, 21px 100%, 0 calc(100% - 21px)); }
.pass-in::after { content: ''; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse 70% 50% at 85% 100%, color-mix(in srgb, var(--c) 16%, transparent), transparent 70%); }
.pass-head { display: flex; align-items: center; gap: .75rem; padding: .9rem 1.4rem; overflow: hidden;
  background: linear-gradient(90deg, color-mix(in srgb, var(--c) 16%, transparent), transparent 70%);
  border-bottom: 1px solid color-mix(in srgb, var(--c) 30%, transparent); }
.pass-hatch { width: 54px; height: 11px; flex-shrink: 0;
  background: repeating-linear-gradient(115deg, var(--c) 0 3px, transparent 3px 7px); opacity: .9; }
.pass-num { position: absolute; right: 1.1rem; bottom: .2rem; font-size: 6.5rem; line-height: 1; font-weight: 900;
  /* a soft filled fade, not an outline: outlining this variable font draws its overlapping shapes (a stray box on the 4) */
  background: linear-gradient(180deg, color-mix(in srgb, var(--c) 34%, transparent), color-mix(in srgb, var(--c) 4%, transparent) 85%);
  -webkit-background-clip: text; background-clip: text; color: transparent; letter-spacing: -.04em; pointer-events: none; }
.pass-book { position: relative; z-index: 1; }
.pass-card:hover .pass-book { text-decoration: underline; text-underline-offset: 5px; }
@media (min-width: 1024px) {
  .pass-deck { display: flex; justify-content: center; align-items: stretch; perspective: 1400px; padding: 1.75rem 0; }
  /* one long bar across the rack, held up by two rods; every pass hangs from it on a longer strap */
  .pass-rail { display: block; position: absolute; z-index: 30; left: 6%; right: 6%; top: 1.75rem; height: 14px; border-radius: 7px; pointer-events: none;
    background: linear-gradient(180deg, #e2e8f0, #94a3b8 35%, #334155 70%, #1e293b); box-shadow: 0 6px 18px rgba(0,0,0,.65), inset 0 1px 0 rgba(255,255,255,.6); }
  .pass-rail::before, .pass-rail::after { content: ''; position: absolute; top: 2px; width: 22px; height: 10px; border-radius: 5px;
    background: repeating-linear-gradient(115deg, #facc15 0 4px, #0b0b0b 4px 8px); }
  .pass-rail::before { left: -4px; } .pass-rail::after { right: -4px; }
  .pass-rail i { position: absolute; bottom: 100%; width: 6px; height: 12rem;
    background: linear-gradient(0deg, #64748b, rgba(100,116,139,0)); }
  .pass-rail i:first-child { left: 7%; } .pass-rail i:last-child { right: 7%; }
  .pass-slot { --strap: 4.25rem; flex: 0 0 min(25.5rem, 33vw); filter: brightness(.62) saturate(.8);
    transform: rotateY(-9deg) scale(.93); transform-origin: 50% 0;
    transition: transform .45s cubic-bezier(.2,.8,.2,1), filter .35s ease; }
  .pass-slot::before { display: none; }
  .pass-strap { top: 6px; height: calc(var(--strap) - 2px); }   /* starts inside the bar: nothing shows above it */
  .pass-slot + .pass-slot { margin-left: -9.5rem; }
  .pass-slot.pass-on { filter: none; transform: translateY(-6px) rotateY(0) scale(1.03); }
  .pass-slot.pass-on ~ .pass-slot { transform: rotateY(9deg) scale(.93); }
  .pass-deck.is-rest .pass-slot { filter: none; transform: none; }
}
@media (prefers-reduced-motion: reduce) { .pass-card, .pass-slot { transition: none; } }
.pv-vault-wrap { -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 8rem, #000 15rem, transparent 25rem); mask-image: linear-gradient(180deg, transparent 0, #000 8rem, #000 15rem, transparent 25rem); }
@media (min-width: 640px) { .pv-vault-wrap { -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 9rem, #000 18rem, transparent 29rem); mask-image: linear-gradient(180deg, transparent 0, #000 9rem, #000 18rem, transparent 29rem); } }
.pv-vault { transform: translate(-50%, -50%); animation: pvTurn 90s linear infinite; will-change: transform; }
.pv-vault-in { animation-duration: 60s; animation-direction: reverse; }
@keyframes pvTurn { from { transform: translate(-50%, -50%) rotate(0deg); } to { transform: translate(-50%, -50%) rotate(360deg); } }
.pv-beam { background: linear-gradient(0deg, rgba(250,204,21,.16), rgba(250,204,21,.04) 55%, transparent);
  clip-path: polygon(38% 0, 62% 0, 100% 100%, 0 100%); }
.pv-beam-r { background: linear-gradient(0deg, rgba(34,211,238,.14), rgba(34,211,238,.03) 55%, transparent); }
/* the two light beams sweep slowly to and fro from their source at the top (transform only) */
.pv-beam { transform-origin: 50% 0; animation: pvSweep 7s ease-in-out infinite alternate; will-change: transform; }
.pv-beam-r { animation-name: pvSweepR; animation-duration: 8.5s; }
@keyframes pvSweep { from { transform: rotate(9deg); } to { transform: rotate(-12deg); } }
@keyframes pvSweepR { from { transform: rotate(-9deg); } to { transform: rotate(12deg); } }
@media (prefers-reduced-motion: reduce) { .pv-beam { animation: none; } }
.pv-floor { background:
    linear-gradient(0deg, rgba(250,204,21,.10), transparent 70%),
    repeating-linear-gradient(90deg, rgba(250,204,21,.10) 0 1px, transparent 1px 70px),
    repeating-linear-gradient(0deg, rgba(250,204,21,.08) 0 1px, transparent 1px 42px);
  transform: perspective(500px) rotateX(58deg); transform-origin: bottom center;
  -webkit-mask-image: linear-gradient(0deg, #000 30%, transparent); mask-image: linear-gradient(0deg, #000 30%, transparent); }
.tf-hex-fade { -webkit-mask-image: linear-gradient(180deg, #000 60%, transparent); mask-image: linear-gradient(180deg, #000 60%, transparent); }
/* Energon conduit: a thin gold line with two bright pulses travelling down it (transform-only) */
.pv-conduit { width: 2px; transform: translateX(-50%); overflow: hidden;
  background: linear-gradient(180deg, rgba(250,204,21,.05), rgba(250,204,21,.55) 50%, rgba(250,204,21,.05)); box-shadow: 0 0 12px rgba(250,204,21,.35); }
.pv-conduit i { position: absolute; left: -2px; width: 6px; height: 34px; top: -34px; border-radius: 6px;
  background: linear-gradient(180deg, transparent, #fff6b8, #facc15, transparent); filter: drop-shadow(0 0 6px rgba(250,204,21,.9));
  animation: pvPulse 1.6s cubic-bezier(.5,0,.5,1) infinite; will-change: transform; }
.pv-conduit i + i { animation-delay: .8s; }
@keyframes pvPulse { from { transform: translateY(0); } to { transform: translateY(calc(6rem + 68px)); } }
.pv-glyphs {
  -webkit-mask-image: linear-gradient(180deg, transparent, #000 22rem); mask-image: linear-gradient(180deg, transparent, #000 22rem);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120' fill='none' stroke='%23facc15' stroke-width='1.2'%3E%3Cpath d='M10 10h18v8H18v10M50 12h20M60 12v16M90 10l10 10-10 10M14 60h14l6 6v12M54 56h12v12H54zM92 60h16M100 52v16M12 100h10l8-8M52 96v14h16M90 100h20v10'/%3E%3C/svg%3E");
  background-size: 120px 120px; }
/* Prize figures: gold winner, silver, bronze */
.pz-gold { background: linear-gradient(180deg, #fff6b8 0%, #fde047 35%, #facc15 60%, #d97706 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.pz-silver { background: linear-gradient(180deg, #ffffff 0%, #e2e8f0 45%, #94a3b8 70%, #cbd5e1 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.pz-bronze { background: linear-gradient(180deg, #ffe4c7 0%, #f0a868 40%, #c2702e 70%, #8a4b1c 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.prize-glow { background: radial-gradient(circle, rgba(250,204,21,.28) 0%, rgba(217,154,28,.1) 45%, transparent 70%); animation: prizeGlow 5s ease-in-out infinite; }
@keyframes prizeGlow { 0%,100% { opacity: .65; } 50% { opacity: 1; } }
.prize-mote { background: #fde68a; box-shadow: 0 0 8px rgba(250,204,21,.9); opacity: 0; }
.prize-in .prize-mote { animation: prizeMote linear infinite; }
@keyframes prizeMote { 0% { transform: translateY(14px); opacity: 0; } 15% { opacity: .85; } 80% { opacity: .5; } 100% { transform: translateY(-60px); opacity: 0; } }
.prize-trophy { perspective: 850px; filter: drop-shadow(0 14px 26px rgba(0,0,0,.6)) drop-shadow(0 0 22px rgba(250,204,21,.3)); }
.tr-3d { transform-style: preserve-3d; }
/* idle after the transformation: gentle float + a slow mechanical 3D twist */
.prize-in .tr-3d { animation: trLock .2s ease-out .58s both, trophyFloat 5s ease-in-out .95s infinite, trophyTwist 7s ease-in-out 1.1s infinite; }
@keyframes trophyFloat { 0%,100% { transform: translateY(0) rotateY(0); } 50% { transform: translateY(-9px) rotateY(0); } }
@keyframes trophyTwist { 0%,100% { transform: rotateY(-13deg); } 50% { transform: rotateY(13deg); } }
@keyframes trLock { 0% { transform: scale(1); } 35% { transform: scale(1.06) translateY(-3px); } 70% { transform: scale(.98); } 100% { transform: none; } }
/* Transformation, Autobot style (about 0.7 s): the base unfolds out of a compact block, the stem extends, the cup turns up from
   upside down and lands on it, the handles swing out, everything locks with a burst of sparks, the star spins in */
.tr-cup, .tr-hL, .tr-hR, .tr-base, .tr-stem, .tr-star, .tr-sparks { opacity: 0; transform-box: fill-box; transform-origin: center; }
.tr-base { transform-origin: 50% 0%; }
.tr-stem { transform-origin: 50% 100%; }
.tr-cup  { transform-origin: 50% 100%; }
.tr-hL   { transform-origin: 100% 15%; }
.tr-hR   { transform-origin: 0% 15%; }
.tr-sparks { transform-origin: 50% 50%; }
.prize-in .tr-base  { animation: trBase  .2s cubic-bezier(.3,1.4,.4,1) 0s both; }
.prize-in .tr-stem  { animation: trStem  .14s cubic-bezier(.3,1.3,.4,1) .14s both; }
.prize-in .tr-cup   { animation: trCup   .25s cubic-bezier(.3,1.25,.4,1) .22s both; }
.prize-in .tr-hL    { animation: trHL    .18s cubic-bezier(.3,1.5,.4,1) .42s both; }
.prize-in .tr-hR    { animation: trHR    .18s cubic-bezier(.3,1.5,.4,1) .42s both; }
.prize-in .tr-sparks{ animation: trSparks .35s ease-out .58s both; }
.prize-in .tr-star  { animation: trStar  .25s cubic-bezier(.2,1.7,.35,1) .6s both; }
@keyframes trBase  { 0% { opacity: 0; transform: translateY(-26px) scale(.35, .25); } 40% { opacity: 1; } 100% { opacity: 1; transform: none; } }
@keyframes trStem  { from { opacity: 1; transform: scaleY(0); } to { opacity: 1; transform: none; } }
@keyframes trCup   { 0% { opacity: 0; transform: translateY(70px) rotate(180deg) scale(.45); } 25% { opacity: 1; } 100% { opacity: 1; transform: none; } }
@keyframes trHL    { from { opacity: 1; transform: rotate(95deg) scale(.4); } to { opacity: 1; transform: none; } }
@keyframes trHR    { from { opacity: 1; transform: rotate(-95deg) scale(.4); } to { opacity: 1; transform: none; } }
@keyframes trSparks { 0% { opacity: 1; transform: scale(.6); } 100% { opacity: 0; transform: scale(1.25); } }
@keyframes trStar  { from { opacity: 0; transform: scale(0) rotate(-200deg); } to { opacity: 1; transform: none; } }
.prize-sweep { transform: translateX(-80px); opacity: 0; }
.prize-in .prize-sweep { animation: prizeSweep .8s ease-out .75s 1 both; }
@keyframes prizeSweep { 0% { transform: translateX(-80px); opacity: 0; } 30% { opacity: .85; } 100% { transform: translateX(220px); opacity: 0; } }
/* pass cards + stat tiles: lift, glow and a sheen on hover */
.lift-card { transition: transform .25s cubic-bezier(.2,.8,.2,1), box-shadow .25s ease, border-color .25s ease; }
.lift-card:hover { transform: translateY(-8px); }
.lift-card::after {
  content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0;
  background: linear-gradient(115deg, transparent 40%, rgba(255,255,255,.12) 50%, transparent 60%);
  background-size: 220% 100%; background-position: 150% 0; transition: opacity .3s ease;
}
.lift-card:hover::after { opacity: 1; animation: cardSheen 1s ease-out; }
@keyframes cardSheen { from { background-position: 150% 0; } to { background-position: -40% 0; } }
.stat-tile { transition: transform .22s cubic-bezier(.2,.8,.2,1), box-shadow .22s ease, border-color .22s ease; }
.stat-tile:hover { transform: translateY(-6px); }
.stat-tile .stat-ico { transition: transform .22s cubic-bezier(.2,1.5,.4,1); }
.stat-tile:hover .stat-ico { transform: scale(1.14) rotate(-6deg); }
.prize-rise { opacity: 0; }
.prize-in .prize-rise { animation: prizeRise .7s cubic-bezier(.2,.8,.2,1) both; }
@keyframes prizeRise { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: none; } }
.prize-amount { font-family: 'Archivo', ui-sans-serif, system-ui, sans-serif; font-stretch: 125%; font-variant-numeric: tabular-nums; filter: drop-shadow(0 3px 0 rgba(0,0,0,.5)) drop-shadow(0 0 28px rgba(250,204,21,.4)); }
.prize-plus { opacity: 0; margin-left: .04em; }
.prize-plus-on { animation: prizePlus .5s cubic-bezier(.2,1.3,.4,1) both; }
@keyframes prizePlus { from { opacity: 0; transform: scale(.4); } to { opacity: 1; transform: none; } }
.prize-heading-sweep {
  position: absolute; inset: 0; pointer-events: none; border-radius: 12px;
  background: linear-gradient(110deg, transparent 38%, rgba(255,255,255,.55) 50%, transparent 62%);
  background-size: 260% 100%; background-repeat: no-repeat; opacity: 0;
}
.prize-in .prize-heading-sweep { animation: prizeHeadSweep 1.3s ease-out .8s 1 both; }
@keyframes prizeHeadSweep { 0% { background-position: 150% 0; opacity: 1; } 100% { background-position: -50% 0; opacity: 0; } }

/* Transformers-style hero buttons: chamfered armour plates (top-left and bottom-right corners cut).
   Gold = action (REGISTER, EXPLORE); Ratchet's energon blue = the second action (MEET THE LEADERS, MY PASS).
   All motion is transform / opacity, so nothing repaints over the 3D canvas. */
.tfb { --cut: 12px; position: relative; display: inline-flex; align-items: center; justify-content: center; gap: .5rem;
  font-weight: 900; text-transform: uppercase; overflow: hidden; isolation: isolate;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  transition: transform .2s ease, filter .2s ease; }
.tfb:hover { transform: translateY(-2px); filter: brightness(1.08); }
.tfb:active { transform: translateY(0) scale(.98); }
/* "← SITE" cover: the insignia and a thin gold line on the arena's dark, fading into the home page once the 3D is built */
.site-cover { position: fixed; inset: 0; z-index: 70; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.4rem;
  background: radial-gradient(ellipse 60% 50% at 50% 45%, #0b1730, #03050b 70%); transition: opacity .6s ease, visibility .6s; }
.site-cover.is-off { opacity: 0; visibility: hidden; }
.site-cover-bar { position: relative; width: 9rem; height: 2px; overflow: hidden; background: rgba(148,163,184,.2); }
.site-cover-bar i { position: absolute; inset: 0; width: 40%; background: linear-gradient(90deg, transparent, #facc15, transparent); animation: coverRun 1.1s ease-in-out infinite; }
@keyframes coverRun { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
/* gold plate with a lit top edge */
.tfb-gold { color: #1a1200;
  background:
    linear-gradient(180deg, rgba(255,255,255,.55) 0 1px, transparent 1px),
    linear-gradient(180deg, #fde047, #fbbf24 55%, #f59e0b); }
/* Ratchet's energon-blue plate with a lit top edge: REGISTER NOW's twin for the second action (MEET THE LEADERS, MY PASS) */
.tfb-blue { color: #031820;
  background:
    linear-gradient(180deg, rgba(255,255,255,.55) 0 1px, transparent 1px),
    linear-gradient(180deg, #7ee8fb, #3fe0ff 50%, #0aa5c7); }
/* Google's G on a small white chamfered badge inside a gold key */
.g-badge { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; background: #fff;
  clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px); box-shadow: inset 0 -1px 0 rgba(0,0,0,.15); }
/* steel plate: 1px cyan edge (outer layer) around a gunmetal face */
.tfb-steel { padding: 1px; color: #e2e8f0; font-family: 'IBM Plex Mono', ui-monospace, monospace;
  background: linear-gradient(135deg, #22d3ee, rgba(34,211,238,.25) 45%, #67e8f9); }
.tfb-in { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; overflow: hidden;
  clip-path: polygon(calc(var(--cut) - 1px) 0, 100% 0, 100% calc(100% - var(--cut) + 1px), calc(100% - var(--cut) + 1px) 100%, 0 100%, 0 calc(var(--cut) - 1px));
  background: linear-gradient(180deg, rgba(103,232,249,.12) 0 1px, transparent 1px), linear-gradient(180deg, #1e293b, #0b1220); }
/* GET OPTIMUS ID (signed out): the same gold plate as REGISTER NOW */
.tfb-id-get { --cut: 9px; }
.tfb-id-get .tfb-in { background: none; clip-path: none; }
.tfb-steel:hover .tfb-in { background: linear-gradient(180deg, rgba(103,232,249,.25) 0 1px, transparent 1px), linear-gradient(180deg, #24344d, #0e1a2e); }
/* Transformation console (first visit to a leader) */
.hud-plate { --cut: 16px; position: relative;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  background: linear-gradient(180deg, rgba(255,255,255,.10) 0 1px, transparent 1px), linear-gradient(180deg, #131b2c, #070b14);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 60%, transparent), inset 0 -22px 36px -24px color-mix(in srgb, var(--c) 55%, transparent); }
.hud-label { font-family: 'Archivo', sans-serif; font-weight: 800; font-stretch: 125%; text-transform: uppercase; letter-spacing: .3em; font-size: 10px; color: #cbd5e1; }
.hud-hatch { width: 34px; height: 9px; }
.hud-live { font-family: 'IBM Plex Mono', monospace; font-size: 10px; font-weight: 700; letter-spacing: .3em; color: var(--c); animation: hudBlink 1s steps(2, start) infinite; }
@keyframes hudBlink { to { visibility: hidden; } }
.hud-name { font-family: 'Archivo', sans-serif; font-weight: 900; font-stretch: 62%; text-transform: uppercase; letter-spacing: .1em; font-size: clamp(1.5rem, 4.4vw, 2rem); line-height: 1; }
.hud-track { height: 10px; transform: skewX(-24deg); background: repeating-linear-gradient(90deg, rgba(148,163,184,.16) 0 15px, transparent 15px 19px); }
.hud-fill { height: 100%; background: repeating-linear-gradient(90deg, var(--c) 0 15px, transparent 15px 19px); filter: drop-shadow(0 0 5px var(--c)); }
.hud-step { color: #475569; animation: hudStep .45s ease forwards; }
.hud-step-last { animation-name: hudStepLast; }
.hud-chev { color: #334155; }
@keyframes hudStep { to { color: #e2e8f0; } }
@keyframes hudStepLast { to { color: var(--c); text-shadow: 0 0 10px var(--c); } }
@media (prefers-reduced-motion: reduce) { .hud-live { animation: none; } .hud-step { animation-duration: .01s; } }

/* Site scrollbar: the native page scrollbar is hidden (it took width on some pages and not others, which shifted
   the whole layout at every switch); SiteScrollbar shows a gold progress line along the top instead. */
html.custom-scroll { scrollbar-width: none; }
/* No pull-to-refresh / rubber-band at the page ends: on phones a swipe down at the top of the techno-fest page is
   the way back to the home page (see the 'explored' effect), and the browser used to reload the site instead. */
html, body { overscroll-behavior-y: none; }
html.custom-scroll::-webkit-scrollbar { display: none; }
.site-sb { position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 70; opacity: 0; pointer-events: none;
  background: rgba(15,23,42,.55); transition: opacity .3s ease; }
.site-sb.is-on { opacity: 1; }
.site-sb-thumb { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); will-change: transform;
  background: linear-gradient(90deg, rgba(245,158,11,.75), #fde047); box-shadow: 0 0 8px rgba(250,204,21,.55), 0 0 2px rgba(253,224,71,.9); }
/* Popups and other inner scroll areas: the same slim, dark, gold-thumbed look */
.custom-scroll .overflow-y-auto { scrollbar-width: thin; scrollbar-color: rgba(250,204,21,.55) transparent; }
.custom-scroll .overflow-y-auto::-webkit-scrollbar { width: 6px; }
.custom-scroll .overflow-y-auto::-webkit-scrollbar-thumb { background: rgba(250,204,21,.55); border-radius: 3px; }
.custom-scroll .overflow-y-auto::-webkit-scrollbar-track { background: transparent; }

/* Header jumps: the destination's content fades up as it arrives */
.jump-in { animation: jumpIn .45s cubic-bezier(.2,.8,.2,1) both; }
@keyframes jumpIn { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }

/* Allspark roster: armour wall + insignia, fading into plain dark steel at both ends */
.roster-sec { background: transparent; }
/* the leaders' own light on the shared scene: a cool spotlight high up and a warm one low down */
.roster-glow { background: radial-gradient(ellipse 60% 30% at 50% 18%, rgba(56,189,248,.06), transparent 70%),
  radial-gradient(ellipse 70% 35% at 50% 80%, rgba(250,204,21,.05), transparent 70%);
  -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 9rem, #000 calc(100% - 9rem), transparent 100%);
  mask-image: linear-gradient(180deg, transparent 0, #000 9rem, #000 calc(100% - 9rem), transparent 100%); }
.roster-bg { -webkit-mask-image: linear-gradient(180deg, transparent 0, transparent 15rem, #000 32rem, #000 calc(100% - 26vh), transparent 100%);
  mask-image: linear-gradient(180deg, transparent 0, transparent 15rem, #000 32rem, #000 calc(100% - 26vh), transparent 100%); }
/* plain dark steel behind the heading; the plates fade in below it */
.roster-ins-track { top: 13rem; }
.roster-wall { background-position: center top; background-size: 960px 480px; background-repeat: repeat; opacity: .9; }
.roster-wall::after { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse 80% 60% at 50% 50%, transparent 35%, rgba(3,5,11,.7) 100%); }
.roster-insignia { opacity: .75; }
.tier-low .roster-bot img { filter: none !important; }

/* Announcements: plain dark steel between the techno-fest page and the prizes (both meet it on #03050b) */
.ann-sec { background: #03050b; }
/* comms panel: cyan glow and scan lines, faded out at the top and bottom so the section has no hard edge */
.ann-bg { background: radial-gradient(ellipse 55% 60% at 50% 45%, rgba(34,211,238,.08), transparent 72%),
    repeating-linear-gradient(180deg, rgba(63,224,255,.045) 0 1px, transparent 1px 5px);
  -webkit-mask-image: linear-gradient(180deg, transparent, #000 25%, #000 70%, transparent); mask-image: linear-gradient(180deg, transparent, #000 25%, #000 70%, transparent); }
/* announcement date tile: dark steel, gold top edge, chamfered like the rest of the site */
.ann-date { flex: none; display: flex; flex-direction: column; align-items: center; width: 3.6rem; padding: .5rem 0 .45rem;
  background: linear-gradient(180deg, #141d30, #0a111e); box-shadow: inset 0 2px 0 #facc15, inset 0 0 0 1px rgba(148,163,184,.22);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%); }
.ann-day { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; font-size: 1.85rem; line-height: 1; color: #f8fafc; }
.ann-mon { margin-top: .25rem; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: .62rem; font-weight: 700; letter-spacing: .2em; margin-right: -.2em; color: #fbbf24; }
.ann-yr { margin-top: .05rem; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: .55rem; letter-spacing: .14em; margin-right: -.14em; color: #64748b; }

/* Timeline: sticky title on the left, a rail on the right that fills as it scrolls past */
.tl-sec { background: transparent; }
.tl-sec::before { content: ''; position: absolute; inset: 0; pointer-events: none;
  /* a warm glow on the shared scene; no edges of its own, so the section has no visible top or bottom line */
  background: radial-gradient(60rem 30rem at 85% 22rem, rgba(245,158,11,.07), transparent 70%); }
.tl-block { display: grid; gap: 2.25rem; }
.tl-block + .tl-block { margin-top: 5.5rem; }
@media (min-width: 1024px) {
  .tl-block { grid-template-columns: minmax(0, 4fr) minmax(0, 8fr); gap: 2.5rem; align-items: start; }

}
.tl-num { font-family: ui-monospace, monospace; font-size: .75rem; font-weight: 700; color: #fbbf24; letter-spacing: .2em;
  padding-bottom: 2px; border-bottom: 2px solid rgba(251,191,36,.6); }
/* The heading column scrolls with the page (it no longer sticks), and the big titles are sized from the column's own
   width (cqi), not the screen's: the longest word (HACKATHON) always fits, at any screen size. */
.tl-head, .sec-col { container-type: inline-size; }
/* prize section: the internship note under the hackathon podium */
.intern-title { font-family: 'Archivo', sans-serif; font-weight: 900; font-stretch: 62%; text-transform: uppercase; letter-spacing: .02em; word-spacing: .2em;
  font-size: clamp(1.6rem, 3.4vw, 2.3rem); line-height: 1; color: #f8fafc; }
.intern-sub { margin-top: .3rem; font-family: 'Archivo', sans-serif; font-weight: 900; font-stretch: 62%; text-transform: uppercase; letter-spacing: .02em; word-spacing: .2em;
  font-size: clamp(1.15rem, 2.4vw, 1.6rem); line-height: 1.05;
  background: linear-gradient(180deg, #fde68a 0%, #f59e0b 60%, #ea580c 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
/* Gallery: chamfered frames with a gold edge on the page's dark; the first photo is the feature */
.gal-sec { background: transparent; }
.gal-sec::before { content: ''; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(56rem 28rem at 50% 30%, rgba(250,204,21,.06), transparent 70%); }
.gal-row { position: relative; display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem; }
.gal-strip { position: relative; overflow: hidden; padding: .25rem 0;
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 5%, #000 95%, transparent); mask-image: linear-gradient(90deg, transparent, #000 5%, #000 95%, transparent); }
/* each photo carries its own gap (margin) so the two copies are exactly equal and the loop has no seam */
.gal-track { display: flex; width: max-content; animation: galRun var(--dur, 40s) linear infinite; will-change: transform; }
.gal-track .gal-item { margin-right: 1rem; }
.gal-strip:hover .gal-track, .gal-strip:focus-within .gal-track { animation-play-state: paused; }
@keyframes galRun { from { transform: translateX(-50%); } to { transform: translateX(0); } }   /* moves rightward */
@media (prefers-reduced-motion: reduce) {
  .gal-strip { overflow-x: auto; -webkit-mask-image: none; mask-image: none; }
  .gal-track { animation: none; }
  .gal-track .gal-item[aria-hidden="true"] { display: none; }
}
.gal-item { flex: none; }
.gal-frame { --cut: 16px; --gh: clamp(220px, 28vw, 340px); position: relative; display: block; height: var(--gh); overflow: hidden; cursor: zoom-in;
  background: #0b1220;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut)); }
.gal-frame img { display: block; height: 100%; width: auto; max-width: none; transition: transform .6s cubic-bezier(.2,.8,.2,1), filter .4s ease; filter: saturate(.92); }
.gal-frame::after { content: ''; position: absolute; inset: 0; pointer-events: none; clip-path: inherit;
  box-shadow: inset 0 0 0 1px rgba(250,204,21,.35), inset 0 -70px 60px -40px rgba(3,5,11,.85); transition: box-shadow .3s ease; }
.gal-frame:hover img, .gal-frame:focus-visible img { transform: scale(1.06); filter: saturate(1.05); }
.gal-frame:hover::after, .gal-frame:focus-visible::after { box-shadow: inset 0 0 0 2px rgba(250,204,21,.85), inset 0 -70px 60px -40px rgba(3,5,11,.85); }
.gal-cap { position: absolute; left: 0; right: 0; bottom: 0; z-index: 1; display: flex; align-items: center; gap: .6rem; padding: .7rem .9rem; text-align: left; }
.gal-tag { flex: none; padding: .18rem .5rem; font-family: 'Archivo', sans-serif; font-stretch: 115%; font-weight: 800; font-size: .6rem; letter-spacing: .2em;
  text-transform: uppercase; color: #0b0f17; background: linear-gradient(180deg, #fde047, #f59e0b); }
.gal-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; font-size: .85rem; color: #f8fafc; }
/* the viewer */
.gal-view { position: fixed; inset: 0; z-index: 90; display: flex; align-items: center; justify-content: center; padding: 3.5rem 1rem; background: rgba(3,5,11,.94); }
.gal-view-frame { --cut: 22px; position: relative; max-width: min(1200px, 100%); max-height: 100%; display: flex; flex-direction: column;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  background: #0b1220; box-shadow: inset 0 0 0 1px rgba(250,204,21,.45); }
.gal-view-frame img { display: block; max-width: 100%; max-height: calc(100dvh - 10rem); object-fit: contain; }
.gal-view-cap { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .75rem 1rem; }
.gal-view-cap > span:first-child { display: flex; align-items: center; gap: .6rem; }
.gal-count { flex: none; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: .75rem; letter-spacing: .2em; color: #fbbf24; }
.gal-nav, .gal-close { position: absolute; display: flex; align-items: center; justify-content: center; color: #f8fafc;
  background: rgba(15,23,42,.85); box-shadow: inset 0 0 0 1px rgba(250,204,21,.45); transition: background .2s ease, color .2s ease; }
.gal-nav { top: 50%; width: 2.75rem; height: 2.75rem; transform: translateY(-50%); }
.gal-prev { left: .75rem; } .gal-next { right: .75rem; }
.gal-close { top: .9rem; right: .9rem; width: 2.5rem; height: 2.5rem; }
.gal-nav:hover, .gal-close:hover { background: #facc15; color: #0b0f17; }
@media (prefers-reduced-motion: reduce) { .gal-frame img { transition: none; } }

/* Contact dossier: a chamfered dark-steel panel with a gold edge and corner brackets; person cards with a call key */
.dossier { --cut: 22px; position: relative; padding: 2rem 1.25rem 1.5rem; background: linear-gradient(180deg, rgba(250,204,21,.07) 0 1px, transparent 1px), linear-gradient(180deg, #0c1322, #070b14);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  box-shadow: inset 0 0 0 1px rgba(250,204,21,.28); }
@media (min-width: 640px) { .dossier { padding: 2.5rem 2.5rem 1.75rem; } }
.dossier .sec-title { margin-top: .5rem; }
.dos-sub { margin-top: .7rem; font-family: 'Archivo', sans-serif; font-stretch: 112%; font-weight: 600; font-size: .72rem; letter-spacing: .16em; text-transform: uppercase; color: #94a3b8; line-height: 1.7; }
.dos-rule { height: 1px; margin: 1.6rem 0; background: linear-gradient(90deg, rgba(250,204,21,.55), rgba(34,211,238,.25) 50%, transparent); }
.dos-group { display: flex; align-items: center; gap: .6rem; margin-bottom: .9rem; font-family: 'Archivo', sans-serif; font-stretch: 125%; font-weight: 800;
  font-size: .78rem; letter-spacing: .3em; text-transform: uppercase; }
.dos-group i { width: 8px; height: 8px; transform: rotate(45deg); }
.dos-group.dos-gold { color: #fbbf24; } .dos-group.dos-gold i { background: #facc15; box-shadow: 0 0 8px rgba(250,204,21,.8); }
.dos-group.dos-cyan { color: #67e8f9; } .dos-group.dos-cyan i { background: #22d3ee; box-shadow: 0 0 8px rgba(34,211,238,.8); }
.dos-grid { display: grid; gap: .85rem; }
@media (min-width: 768px) {
  .dos-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dos-grid > :last-child:nth-child(odd) { grid-column: 1 / -1; justify-self: center; width: calc(50% - .43rem); }
}
.dos-card { --cut: 12px; display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1.05rem 1.15rem;
  background: linear-gradient(180deg, rgba(148,163,184,.08) 0 1px, transparent 1px), linear-gradient(180deg, #111a2b, #0a101c);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  box-shadow: inset 0 0 0 1px rgba(71,85,105,.55), inset 3px 0 0 var(--edge); }
.dos-card.dos-gold { --edge: #facc15; } .dos-card.dos-cyan { --edge: #22d3ee; }
.dos-name { font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 900; font-size: 1.3rem; line-height: 1.05; text-transform: uppercase; color: #f8fafc;
  overflow-wrap: anywhere; }
.dos-role { margin-top: .3rem; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: .68rem; letter-spacing: .16em; text-transform: uppercase; color: #94a3b8; }
.dos-call { --cut: 8px; flex: none; display: inline-flex; align-items: center; gap: .45rem; padding: .5rem .8rem; white-space: nowrap;
  font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 700; font-size: .85rem; letter-spacing: .04em; color: #fde68a;
  background: rgba(250,204,21,.1); box-shadow: inset 0 0 0 1px rgba(250,204,21,.55);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut)); transition: background .2s ease, color .2s ease; }
.dos-card.dos-cyan .dos-call { color: #a5f3fc; background: rgba(34,211,238,.1); box-shadow: inset 0 0 0 1px rgba(34,211,238,.55); }
.dos-call:hover { background: rgba(250,204,21,.22); color: #fff; }
.dos-card.dos-cyan .dos-call:hover { background: rgba(34,211,238,.22); }
@media (max-width: 420px) { .dos-card { flex-direction: column; align-items: flex-start; } }
.sec-col .sec-title { font-size: clamp(2.4rem, 17.5cqi, 4.6rem); }
.tl-big { margin-top: .9rem; font-family: 'Archivo', sans-serif; font-weight: 900; font-stretch: 62%; text-transform: uppercase;
  font-size: clamp(3.4rem, 9vw, 6.25rem); font-size: clamp(2.6rem, 20cqi, 6.25rem); line-height: .9; letter-spacing: .01em;
  background: linear-gradient(180deg, #fde68a 0%, #f59e0b 55%, #ea580c 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 18px rgba(245,158,11,.25)); }
.tl-sub { margin-top: 1.1rem; color: #94a3b8; font-size: .95rem; max-width: 24rem; }
.tl-sub p { margin-top: .75rem; }
.tl-tabs { display: inline-flex; gap: .4rem; padding: .3rem; border: 1px solid #1e293b; background: rgba(2,6,23,.8);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); }
.tl-tab { padding: .55rem 1rem; font-family: ui-monospace, monospace; font-size: .7rem; font-weight: 700; letter-spacing: .22em; text-transform: uppercase;
  color: #f8fafc; transition: color .2s ease, background .2s ease; }
.tl-tab:hover { color: #fde68a; }
.tl-tab.is-on { color: #0b0f17; background: linear-gradient(180deg, #fde047, #f59e0b);
  clip-path: polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px); }

.tl-rail { --tl-fill: 0px; position: relative; padding-left: 2.25rem; }
.tl-rail::before, .tl-rail::after { content: ''; position: absolute; left: 7px; top: 8px; width: 2px; }
.tl-rail::before { height: var(--tl-end, 0px); background: linear-gradient(180deg, #334155, rgba(51,65,85,.4)); }
.tl-rail::after { height: var(--tl-fill); background: linear-gradient(180deg, #fde047, #f59e0b 70%, #ea580c);
  box-shadow: 0 0 10px rgba(245,158,11,.55); transition: height .25s ease-out; }
.tl-item { position: relative; padding-bottom: 2.6rem; }
.tl-item:last-child { padding-bottom: 0; }
.tl-compact { display: grid; grid-auto-rows: 1fr; }   /* every row as tall as the tallest: equal gaps between the nodes */
.tl-compact .tl-item, .tl-compact .tl-item:last-child { padding-bottom: 1.9rem; }
.tl-node { position: absolute; left: -2.25rem; top: 0; width: 16px; height: 16px; z-index: 1;
  background: #0b1220; border: 2px solid #475569; transform: rotate(45deg) scale(.8);
  transition: background .3s ease, border-color .3s ease, transform .3s ease, box-shadow .3s ease; }
.tl-item.is-on .tl-node { background: #fbbf24; border-color: #fde68a; transform: rotate(45deg) scale(1);
  box-shadow: 0 0 0 4px rgba(251,191,36,.15), 0 0 14px rgba(251,191,36,.7); }
.tl-when { font-family: 'Archivo', sans-serif; font-stretch: 70%; font-size: 1.5rem; font-weight: 900; letter-spacing: .04em;
  text-transform: uppercase; color: #64748b; line-height: 1; margin-top: -2px; transition: color .3s ease; }
.tl-compact .tl-when { font-size: 1.25rem; letter-spacing: .03em; margin-top: -1px; }
@media (min-width: 640px) { .tl-compact .tl-item { grid-template-columns: 12.5rem minmax(0, 1fr); } }
.tl-item.is-on .tl-when { color: #fbbf24; }
.tl-title { margin-top: .35rem; font-family: 'Archivo', sans-serif; font-weight: 800; font-stretch: 85%; font-size: 1.35rem; line-height: 1.2;
  color: #cbd5e1; letter-spacing: .01em; transition: color .3s ease; }
.tl-item.is-on .tl-title { color: #fff; }
.tl-text { margin-top: .4rem; color: #94a3b8; font-size: .95rem; line-height: 1.6; }
@media (min-width: 640px) {
  .tl-item { display: grid; grid-template-columns: 10.5rem minmax(0, 1fr); gap: 1.25rem; }
  .tl-title { margin-top: -4px; }
}
.tl-times { margin-top: .8rem; display: grid; gap: .35rem; }
.tl-times li { display: flex; align-items: center; gap: .9rem; color: #e2e8f0; font-size: .95rem; }
/* each time as a small gold tag, in the same condensed type as the timeline's dates */
.tl-t { flex: none; min-width: 6.4rem; padding: .22rem .6rem .2rem; font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 800;
  font-size: .98rem; letter-spacing: .05em; color: #fde68a; background: linear-gradient(90deg, rgba(250,204,21,.16), rgba(250,204,21,.03));
  border-left: 2px solid #facc15; }
.tl-row { display: grid; gap: .45rem 1rem; padding: .9rem 0; }
.tl-row + .tl-row { border-top: 1px solid rgba(51,65,85,.6); }
@media (min-width: 640px) { .tl-row { grid-template-columns: 10.5rem minmax(0, 1fr); align-items: baseline; } }
.tl-names { display: flex; flex-wrap: wrap; gap: .3rem 1.4rem; }
.tl-name { position: relative; padding-left: .85rem; font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 800; text-transform: uppercase;
  font-size: 1.2rem; line-height: 1.15; color: #f1f5f9; letter-spacing: .01em; }
.tl-name::before { content: ''; position: absolute; left: 0; top: .42em; width: 5px; height: 5px; transform: rotate(45deg); background: #facc15;
  box-shadow: 0 0 6px rgba(250,204,21,.7); }
.tl-note { margin-top: .3rem; color: #94a3b8; font-size: .85rem; line-height: 1.5; }
/* laptops: a day's box is short so the Key Dates column beside it does not run on: the workshop takes a full row
   (label left), the technical and non-technical events sit side by side under it, label on top */
@media (min-width: 1024px) {
  .tl-groups { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 1.25rem; }
  .tl-groups .tl-row:first-child { grid-column: 1 / -1; }
  .tl-groups .tl-row:not(:first-child) { grid-template-columns: none; align-content: start; gap: .5rem; }
  .tl-groups .tl-row:nth-child(3) { border-top: 1px solid rgba(51,65,85,.6); }
  .tl-groups .tl-row:nth-child(n+2) { border-top: 1px solid rgba(51,65,85,.6); }
  .tl-groups .tl-row:nth-child(3) { position: relative; }
  .tl-groups .tl-row:nth-child(3)::before { content: ''; position: absolute; left: -.65rem; top: .85rem; bottom: .85rem; width: 1px; background: rgba(51,65,85,.6); }
  .tl-groups .tl-name { font-size: 1.1rem; }
}
@media (prefers-reduced-motion: reduce) { .tl-rail::after, .tl-node, .tl-when, .tl-title { transition: none; } }

/* Food & Stay: base-camp blueprint (cyan, left) meets an energon-cube stack (gold, right) */
.fs-bg { background: radial-gradient(ellipse 70% 60% at 50% 40%, rgba(250,204,21,.07), transparent 70%), linear-gradient(180deg, #03050b, #060a14 45%, #03050b); }
.fs-blueprint { background-image: linear-gradient(rgba(63,224,255,.08) 1px, transparent 1px), linear-gradient(90deg, rgba(63,224,255,.08) 1px, transparent 1px),
    linear-gradient(rgba(63,224,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(63,224,255,.035) 1px, transparent 1px);
  background-size: 96px 96px, 96px 96px, 24px 24px, 24px 24px;
  -webkit-mask-image: radial-gradient(ellipse 80% 75% at 50% 45%, #000 30%, transparent 85%); mask-image: radial-gradient(ellipse 80% 75% at 50% 45%, #000 30%, transparent 85%); }
.fs-cubes { opacity: .09;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='84' height='96' viewBox='0 0 84 96' fill='none' stroke='%23facc15' stroke-width='1.3'%3E%3Cpath d='M42 8 70 24v32L42 72 14 56V24z'/%3E%3Cpath d='M14 24l28 16 28-16M42 40v32'/%3E%3Cpath d='M42 40 56 32M42 40 28 32' stroke-opacity='.5'/%3E%3C/svg%3E");
  background-size: 84px 96px;
  -webkit-mask-image: radial-gradient(ellipse 85% 80% at 50% 50%, #000 25%, transparent 85%); mask-image: radial-gradient(ellipse 85% 80% at 50% 50%, #000 25%, transparent 85%); }
.fs-card { --cut: 22px; position: relative; padding: 1px;
  background: linear-gradient(140deg, var(--a), rgba(51,65,85,.45) 35%, rgba(51,65,85,.3) 70%, var(--a2));
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut)); }
.fs-card-in { height: 100%; display: flex; flex-direction: column; padding: 1.5rem; background: linear-gradient(180deg, rgba(11,18,32,.96), rgba(6,10,20,.96));
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut)); }
@media (min-width: 640px) { .fs-card-in { padding: 1.75rem 2rem; } }
/* laptops: the page is one screen, so the heading and the boxes are a little more compact */
@media (min-width: 1024px) {
  .fs-page .sec-title { margin-top: .3rem; font-size: clamp(2rem, 3vw, 2.8rem); }
  .fs-card-in { padding: 1.1rem 1.6rem 1.2rem; }
  .fs-h { margin-top: .45rem; font-size: 1.65rem; }
  .fs-page .fs-input { padding: .6rem .9rem; }
  .fs-page .fs-choice, .fs-page .fs-choice-lg { padding: .62rem .6rem; }
  .fs-page .fs-lbl { margin-bottom: .35rem; }
  .fs-page .fs-price { font-size: 4.2rem; }
  .fs-meals li { padding: .45rem 0; }
}
/* short laptop screens: drop the intro line under the title so both boxes still fit without scrolling */
@media (min-width: 1024px) and (max-height: 760px) { .fs-page .fs-sub { display: none; } }
.fs-stay { --a: rgba(63,224,255,.75); --a2: rgba(250,204,21,.3); --acc: #3fe0ff; }
.fs-food { --a: rgba(250,204,21,.85); --a2: rgba(251,146,60,.4); --acc: #facc15; }
.fs-step { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; font-size: 1.6rem; line-height: 1; color: var(--acc); }
.fs-kicker { display: inline-flex; align-items: center; gap: .45rem; font-size: 11px; font-weight: 800; letter-spacing: .3em; text-transform: uppercase; color: var(--acc); }
.fs-h { margin-top: 1rem; font-family: 'Archivo', sans-serif; font-stretch: 70%; font-weight: 900; text-transform: uppercase; line-height: .95;
  font-size: clamp(1.9rem, 4.2vw, 2.6rem); color: #f8fafc; letter-spacing: .01em; }
.fs-lbl { display: block; margin-bottom: .45rem; font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; letter-spacing: .2em; color: #94a3b8; }
.fs-input { width: 100%; padding: .8rem 1rem; font-size: .9rem; color: #f8fafc; background: #050913; border: 1px solid rgba(51,65,85,.9);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); outline: none; transition: border-color .2s; }
.fs-input:focus { border-color: var(--acc); }
.fs-input::placeholder { color: #475569; }
.fs-choice { position: relative; padding: .8rem .6rem; text-align: center; font-size: 12px; font-weight: 800; letter-spacing: .14em; color: #cbd5e1;
  background: #050913; border: 1px solid rgba(51,65,85,.9); transition: color .2s, border-color .2s, background-color .2s;
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); }
.fs-choice:hover { color: #fff; border-color: rgba(148,163,184,.8); }
.fs-choice.is-on { color: #e0fbff; border-color: var(--acc); background: rgba(63,224,255,.12); box-shadow: inset 0 0 0 1px rgba(63,224,255,.35); }
.fs-choice-lg { padding: 1rem .6rem; }
.fs-done { padding: 1.1rem 1.25rem; border: 1px solid rgba(16,185,129,.45); background: rgba(16,185,129,.06);
  clip-path: polygon(12px 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%, 0 12px); }
.fs-only { margin-top: 1.1rem; padding: .3rem .6rem; font-size: 10px; font-weight: 900; letter-spacing: .2em; color: #0b0b0b; background: #facc15; white-space: nowrap;
  clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px); }
.fs-price { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; line-height: .85; font-size: clamp(4rem, 9vw, 5.5rem);
  background: linear-gradient(180deg, #fff7d6 0%, #fde047 35%, #f59e0b 75%, #b45309 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 18px rgba(245,158,11,.25)); }
.fs-meals { border-top: 1px solid rgba(51,65,85,.6); }
.fs-meal-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.fs-meal-row li { display: flex; flex-direction: column; gap: .15rem; padding: .5rem .7rem; background: rgba(250,204,21,.05); box-shadow: inset 0 0 0 1px rgba(250,204,21,.18);
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
.fs-poll { margin-top: auto; padding: .85rem 1rem .9rem; background: rgba(3,7,16,.7); box-shadow: inset 0 0 0 1px rgba(250,204,21,.28);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); }
.fs-count-tag { padding: .15rem .45rem; font-size: 9px; font-weight: 900; letter-spacing: .18em; color: #fde68a; box-shadow: inset 0 0 0 1px rgba(250,204,21,.45); white-space: nowrap; }
.fs-choice-gold.is-on { color: #fff7d6; border-color: #facc15; background: rgba(250,204,21,.14); box-shadow: inset 0 0 0 1px rgba(250,204,21,.4); }
.fs-meals li { display: flex; align-items: baseline; gap: .75rem; padding: .7rem 0; border-bottom: 1px solid rgba(51,65,85,.6); }
.fs-meal { font-family: 'Archivo', sans-serif; font-stretch: 80%; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: #f8fafc; }
.fs-dots { flex: 1; border-bottom: 1px dashed rgba(148,163,184,.25); transform: translateY(-3px); }

/* Passes: access-vault backdrop */
.pv2-bg { background: radial-gradient(ellipse 65% 45% at 50% 30%, rgba(250,204,21,.07), transparent 70%),
  radial-gradient(ellipse 90% 60% at 50% 75%, rgba(34,211,238,.05), transparent 70%); }
.pv2-grid { background-image: linear-gradient(rgba(148,163,184,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,.06) 1px, transparent 1px);
  background-size: 56px 56px; -webkit-mask-image: radial-gradient(ellipse 75% 70% at 50% 45%, #000 30%, transparent 80%); mask-image: radial-gradient(ellipse 75% 70% at 50% 45%, #000 30%, transparent 80%); }
@media (prefers-reduced-motion: reduce) { .jump-in { animation: none; } }

/* FAQ ("Intel briefing"): dark steel with a faint hex grid; chamfered panels that open with a cyan edge */
.faq-bg { background: radial-gradient(ellipse 60% 40% at 50% 18rem, rgba(34,211,238,.08), transparent 70%); }

/* Each see-through section's own backdrop (glow, grid) fades to nothing at its top and bottom edges, so where one
   section meets the next there is no line: only the shared scene runs across the join. */
.pv2-bg, .guests-glow, .sponsors-glow, .tl-sec::before, .gal-sec::before, .faq-bg,
.guests-sec .tf-hex, .sponsors-sec .tf-hex {
  -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 9rem, #000 calc(100% - 9rem), transparent 100%);
  mask-image: linear-gradient(180deg, transparent 0, #000 9rem, #000 calc(100% - 9rem), transparent 100%); }

/* ---- The shared scene from the passes down (CybertronWorld): Cybertron at night ---- */
.cyb-world { position: relative; isolation: isolate; }
/* sticky: it stays on screen while every section from the passes to the FAQ scrolls over it */
.cyb-world-bg { position: sticky; top: 0; height: 100vh; margin-bottom: -100vh; z-index: 0; pointer-events: none; overflow: hidden; }
.cyb-sky { background:
  radial-gradient(ellipse 70% 38% at 50% 86%, rgba(250,204,21,.11), transparent 70%),
  radial-gradient(ellipse 95% 50% at 50% 92%, rgba(34,211,238,.09), transparent 72%),
  radial-gradient(ellipse 60% 45% at 15% 20%, rgba(56,189,248,.05), transparent 70%),
  linear-gradient(180deg, #03050b 0%, #050a17 28%, #0a1428 60%, #0f1c36 80%, #0a1326 100%); }
/* a faint Cybertron hex grid, strongest towards the horizon */
.cyb-hex { opacity: .5;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='56' height='97' viewBox='0 0 56 97'%3E%3Cpath d='M28 0l28 16.2v32.3L28 64.7 0 48.5V16.2zM28 64.7v32.3' fill='none' stroke='%2394a3b8' stroke-opacity='.10' stroke-width='1'/%3E%3C/svg%3E");
  background-size: 56px 97px;
  -webkit-mask-image: linear-gradient(180deg, transparent 0%, rgba(0,0,0,.35) 40%, #000 80%, transparent 100%);
  mask-image: linear-gradient(180deg, transparent 0%, rgba(0,0,0,.35) 40%, #000 80%, transparent 100%); }
.cyb-shards { opacity: .5; }
.cyb-skyline { height: 34vh; min-height: 9rem; max-height: 22rem; filter: drop-shadow(0 -2px 10px rgba(250,204,21,.12)); }
/* the glow at the foot of the towers, as if the city's streets were lit */
.cyb-haze { height: 16vh; background: linear-gradient(180deg, transparent, rgba(250,204,21,.05) 55%, rgba(3,5,11,.85)); }
.cyb-vignette { background: radial-gradient(ellipse 85% 75% at 50% 45%, transparent 55%, rgba(3,5,11,.65) 100%); }
/* the leaders' armour wall above ends on dark steel: the scene rises out of it over a long fade, no edge */
.cyb-world-in { position: absolute; inset: 0 0 auto 0; height: 70vh; z-index: 0; pointer-events: none;
  background: linear-gradient(180deg, #03050b 0%, rgba(3,5,11,.85) 30%, rgba(3,5,11,0) 100%); }
/* the footer carries the scene's last colours on, so the site ends without a seam */
.cyb-footer { background: radial-gradient(ellipse 70% 60% at 50% 0%, rgba(250,204,21,.05), transparent 70%),
  linear-gradient(180deg, #05080f 0%, #04070e 45%, #03050b 100%); }
.tier-low .cyb-skyline { filter: none; }
.faq-label { background: linear-gradient(90deg, #cffafe, #67e8f9 50%, #22d3ee); -webkit-background-clip: text; background-clip: text; filter: drop-shadow(0 0 10px rgba(34,211,238,.35)); }
.faq-item { --cut: 14px; position: relative; background: linear-gradient(180deg, rgba(148,163,184,.10) 0 1px, transparent 1px), linear-gradient(180deg, #0d1422, #090e19);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  box-shadow: inset 0 0 0 1px rgba(71,85,105,.45); transition: box-shadow .3s ease, background .3s ease; }
.faq-item:hover { box-shadow: inset 0 0 0 1px rgba(100,116,139,.7); }
.faq-item.is-open { background: linear-gradient(180deg, rgba(103,232,249,.22) 0 1px, transparent 1px), linear-gradient(180deg, #0f1a2b, #0a111e);
  box-shadow: inset 0 0 0 1px rgba(34,211,238,.55), inset 3px 0 0 0 #facc15, inset 0 0 40px -12px rgba(34,211,238,.35); }
/* Big condensed gold-to-ember numbers, the same gradient as the section headlines (KEY DATES etc.) */
.faq-num { flex-shrink: 0; width: 2.5rem; font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; font-size: 2.4rem;
  line-height: .9; letter-spacing: -.01em; font-variant-numeric: tabular-nums;
  /* closed: dim steel; only the open question's number lights up in gold */
  background: linear-gradient(180deg, #64748b 0%, #475569 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  transition: filter .3s ease; }
.faq-item:hover .faq-num { background-image: linear-gradient(180deg, #94a3b8 0%, #64748b 100%); }
.faq-item.is-open .faq-num { background-image: linear-gradient(180deg, #fde047 0%, #fbbf24 45%, #f97316 100%); }
@media (min-width: 640px) { .faq-num { width: 3.1rem; font-size: 3rem; } }
.faq-key { --c: 8px; position: relative; flex: none; width: 36px; height: 36px; color: #cbd5e1;
  clip-path: polygon(var(--c) 0, 100% 0, 100% calc(100% - var(--c)), calc(100% - var(--c)) 100%, 0 100%, 0 var(--c));
  background: #121b2c; box-shadow: inset 0 0 0 1px rgba(100,116,139,.6); transition: transform .35s cubic-bezier(.2,.8,.2,1), color .3s ease, box-shadow .3s ease; }
.faq-key i { position: absolute; left: 50%; top: 50%; width: 12px; height: 2px; margin: -1px 0 0 -6px; background: currentColor; border-radius: 1px; }
.faq-key i + i { transform: rotate(90deg); }
.faq-item.is-open .faq-key { transform: rotate(135deg); color: #67e8f9; box-shadow: inset 0 0 0 1px rgba(34,211,238,.8); }
.faq-q:focus-visible { outline: 2px solid #67e8f9; outline-offset: -4px; }
.faq-a { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .35s cubic-bezier(.2,.8,.2,1); }
.faq-item.is-open .faq-a { grid-template-rows: 1fr; }
@media (prefers-reduced-motion: reduce) { .faq-a, .faq-key { transition: none; } }

/* Armour plates: every panel and popup gets two cut corners (top-left, bottom-right) like the buttons, with
   the panel's own border colour drawn along each cut (the pseudo-elements inherit it). */
.tf-plate { --cut: 22px; position: relative; border-radius: 0 !important;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut)); }
.tf-plate-sm { --cut: 12px; }
.tf-plate.overflow-y-auto { overflow-x: hidden; }
.tf-plate::before, .tf-plate::after { content: ''; position: absolute; z-index: 2; width: calc(var(--cut) * 1.4142); height: 0;
  border-top: 2px solid; border-color: inherit; pointer-events: none; }
.tf-plate::before { top: 0; left: 0; transform-origin: 0 0; transform: translateY(var(--cut)) rotate(-45deg); }
.tf-plate::after { bottom: 0; right: 0; transform-origin: 100% 0; transform: translateY(calc(var(--cut) * -1)) rotate(-45deg); }
/* Themed action buttons (REGISTER, ENTER ARENA, GET A PASS …): chamfered keys with a lit top edge */
.tfb-c { border-radius: 0 !important; --k: 10px;
  clip-path: polygon(var(--k) 0, 100% 0, 100% calc(100% - var(--k)), calc(100% - var(--k)) 100%, 0 100%, 0 var(--k));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.35), inset 0 -2px 0 rgba(0,0,0,.25); transition: filter .2s ease, transform .2s ease; }
.tfb-c:hover { filter: brightness(1.1); }
/* leader links: the steel key with an edge in that leader's colour */
.tfb-lead { color: #e2e8f0; background: linear-gradient(135deg, var(--c), color-mix(in srgb, var(--c) 25%, transparent) 45%, var(--c)); }
.tfb-lead:hover .tfb-in { background: linear-gradient(180deg, rgba(255,255,255,.12) 0 1px, transparent 1px), linear-gradient(180deg, #1c2638, #0d1524); }
/* "Included in" passes: small access keycards (colour notch, name, price in the pass colour) */
.pass-key { --cut: 7px; display: inline-flex; align-items: center; gap: .6rem; padding: .5rem .85rem .5rem .6rem;
  font-family: 'IBM Plex Mono', monospace; font-size: 10px; font-weight: 700; letter-spacing: .16em; color: #e2e8f0;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  background: linear-gradient(90deg, color-mix(in srgb, var(--c) 22%, transparent), transparent 75%), #0b1220;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 45%, transparent); }
.pass-key i { width: 4px; height: 14px; background: var(--c); box-shadow: 0 0 8px var(--c); transform: skewX(-20deg); }
.pass-key b { color: var(--c); font-weight: 800; }

/* Header ID key: the steel plate with a gold edge and gold lettering (gold = the site's accent) */
.tfb-id { --cut: 9px; --c: #facc15; color: color-mix(in srgb, var(--c) 75%, white);
  background: linear-gradient(135deg, var(--c), color-mix(in srgb, var(--c) 28%, transparent) 45%, color-mix(in srgb, var(--c) 60%, white)); }
.tfb-id .tfb-in { background: linear-gradient(180deg, color-mix(in srgb, var(--c) 16%, transparent) 0 1px, transparent 1px), linear-gradient(180deg, #172033, #0a101c); }
.tfb-id:hover .tfb-in, .tfb-id.is-on .tfb-in { background: linear-gradient(180deg, color-mix(in srgb, var(--c) 30%, transparent) 0 1px, transparent 1px), linear-gradient(180deg, #212c42, #0f1726); }
/* events count beside "Events under …" */
.ev-count { --cut: 7px; display: inline-flex; align-items: baseline; gap: .4rem; padding: .35rem .7rem; font-family: 'IBM Plex Mono', monospace;
  font-size: 10px; font-weight: 700; letter-spacing: .2em; color: #cbd5e1;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  background: color-mix(in srgb, var(--c) 18%, #0b1220); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 60%, transparent); }
.ev-count b { font-size: 15px; color: #fff; letter-spacing: .05em; }
/* Footer social keys: small chamfered plates that light up gold */
.soc-key { --cut: 7px; display: inline-flex; align-items: center; justify-content: center; width: 42px; height: 42px; color: #cbd5e1;
  background: linear-gradient(180deg, rgba(148,163,184,.14) 0 1px, transparent 1px), linear-gradient(180deg, #172033, #0a101c);
  box-shadow: inset 0 0 0 1px rgba(100,116,139,.45);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  transition: color .2s ease, box-shadow .2s ease, transform .2s ease; }
.soc-key:hover, .soc-key:focus-visible { color: #fcd34d; box-shadow: inset 0 0 0 1px rgba(250,204,21,.8), inset 0 -10px 18px -10px rgba(250,204,21,.45); transform: translateY(-2px); }
/* light sweep on hover */
.tfb-sweep { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.tfb-sweep::before { content: ''; position: absolute; top: -20%; bottom: -20%; left: 0; width: 35%;
  background: linear-gradient(100deg, transparent, rgba(255,255,255,.5), transparent);
  transform: translateX(-150%) skewX(-20deg); transition: transform .7s cubic-bezier(.3,.7,.2,1); }
.tfb:hover .tfb-sweep::before { transform: translateX(330%) skewX(-20deg); }

/* EXPLORE: the gold plate, larger, with a light sweep, flowing chevrons and an angular pulse glowing outward */
.explore-btn { gap: .6rem; letter-spacing: .32em; font-size: .78rem; padding: .8rem 1.9rem .8rem 2.5rem; }
@media (min-width: 640px) { .explore-btn { font-size: .85rem; padding: .9rem 2.1rem .9rem 2.8rem; } }
.explore-shine { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.explore-shine::before { content: ''; position: absolute; top: -20%; bottom: -20%; left: 0; width: 38%;
  background: linear-gradient(100deg, transparent, rgba(255,255,255,.75), transparent);
  transform: translateX(-160%) skewX(-20deg); animation: exploreShine 2.8s ease-in-out infinite; will-change: transform; }
.explore-pulse { position: absolute; inset: 0; pointer-events: none; --cut: 12px; background: rgba(250,204,21,.45);
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  animation: explorePulse 2.2s ease-out infinite; will-change: transform, opacity; }
.explore-pulse-2 { animation-delay: 1.1s; }
.explore-chevs { display: inline-flex; flex-direction: column; line-height: 0; margin: -6px 0; }
.explore-chevs svg { margin: -4px 0; animation: exploreChev 1.4s ease-in-out infinite; }
.explore-chevs svg + svg { animation-delay: .2s; }
@keyframes exploreShine { 0%, 45% { transform: translateX(-160%) skewX(-20deg); } 80%, 100% { transform: translateX(330%) skewX(-20deg); } }
@keyframes explorePulse { 0% { transform: scale(1); opacity: .8; } 75%, 100% { transform: scale(1.16, 1.6); opacity: 0; } }
@keyframes exploreChev { 0% { transform: rotate(90deg) translateX(-3px); opacity: 0; } 40% { opacity: 1; } 100% { transform: rotate(90deg) translateX(4px); opacity: 0; } }
/* Short laptop screens (a 1366×768 display leaves ~650px for the page): compact key */
@media (min-width: 640px) and (max-height: 760px) { .explore-btn { padding: .6rem 1.6rem .6rem 2.2rem; font-size: .74rem; } }
@media (prefers-reduced-motion: reduce) { .explore-pulse, .explore-shine::before, .explore-chevs svg { animation: none; } .tfb-sweep::before { transition: none; } }

/* Hero → techno-fest hand-off (vars set by TechnoFestSection on scroll): the hero HUD lifts and fades,
   the fixed 3D arena dims into dark steel. */
.hero-band { opacity: calc(1 - var(--hero-out, 0) * 0.95); transform: translateY(calc(var(--hero-out, 0) * -7vh));
  will-change: opacity, transform; }   /* own layer: the fades in the switches cost no repaint */
.scene-dim { background: #03050b; opacity: calc(var(--scene-dim, 0) * 0.82); will-change: opacity; }
.tf-horizon { --d: clamp(0, calc(var(--p) * 1.6 - 0.1), 1); }
.tf-hz-line { fill: none; stroke: url(#tfHz); stroke-width: 2.2; vector-effect: non-scaling-stroke;
  stroke-dasharray: 1; stroke-dashoffset: calc(1 - var(--d)); filter: drop-shadow(0 0 6px rgba(34,211,238,.9)); }
.tf-hz-core { position: absolute; left: 50%; top: 75%; width: 14px; height: 14px; transform: translate(-50%, -50%) rotate(45deg) scale(calc(0.4 + var(--d) * 0.6));
  background: #fff6c2; box-shadow: 0 0 14px 4px rgba(250,204,21,.85), 0 0 40px 12px rgba(34,211,238,.35); }
@media (prefers-reduced-motion: reduce) { .hero-band { opacity: 1; transform: none; } }

/* Second page while the hero is up: skipped (no size, not painted) but its layout is kept for EXPLORE */
.page2-off { content-visibility: hidden; contain-intrinsic-size: none; }
@supports not (content-visibility: hidden) { .page2-off { display: none; } }

/* The section's one layout (sliding in, as its own page, sliding out): 5rem under the header whose short fade
   blends into the arena while it rises, so nothing about its backdrop changes when a switch ends */
.tf-sec.tf-full { padding-top: 5rem;
  -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 5rem); mask-image: linear-gradient(180deg, transparent 0, #000 5rem); }

/* Techno-fest section: no hard edge with the hero — its top dissolves into the 3D arena through a soft
   fade that is long while the section is just rising (the hero melts into dark steel) and tightens as it
   scrolls in. Words slide in from the sides. */
.tf-sec {
  --fade: 18vh;   /* fixed: an animated mask length repaints the whole section every frame */
  -webkit-mask-image: linear-gradient(180deg, transparent 0, rgba(0,0,0,.35) calc(var(--fade) * .45), #000 var(--fade));
  mask-image: linear-gradient(180deg, transparent 0, rgba(0,0,0,.35) calc(var(--fade) * .45), #000 var(--fade));
}
.tf-word {
  --q: clamp(0, calc(var(--p) * 2.3 - var(--i) * 0.09), 1);
  transform: translateX(calc((1 - var(--q)) * var(--from) * 38vw)) skewX(calc((1 - var(--q)) * var(--from) * -12deg));
  opacity: var(--q);
  will-change: transform, opacity;
}
.tf-kicker {
  --q: clamp(0, calc((var(--p) - 0.6) * 6), 1);
  /* opacity and transform only: an animated letter-spacing re-lays out the text on every frame of EXPLORE */
  opacity: var(--q); transform: translateY(calc((1 - var(--q)) * 18px)) scaleX(calc(1 + (1 - var(--q)) * 0.12));
}
.tf-stat {
  --q: clamp(0, calc((var(--p) - 0.72) * 8 - var(--k) * 0.3), 1);
  opacity: var(--q); transform: translateY(calc((1 - var(--q)) * 34px));
  /* chamfered Cybertron plate: the outer layer is the gold edge, the inner one the panel */
  background: linear-gradient(135deg, rgba(250,204,21,.75), rgba(34,211,238,.35) 60%, rgba(250,204,21,.5));
  padding: 1px;
  clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px);
}
.tf-stat-in {
  background: linear-gradient(180deg, rgba(15,23,42,.96), rgba(3,7,18,.96));
  clip-path: polygon(13px 0, 100% 0, 100% calc(100% - 13px), calc(100% - 13px) 100%, 0 100%, 0 13px);
}
.tf-energon { background: linear-gradient(180deg, #ecfeff 0%, #67e8f9 35%, #22d3ee 60%, #0891b2 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.tf-decepticon { background: linear-gradient(180deg, #ffe4e6 0%, #fca5a5 35%, #ef4444 60%, #b91c1c 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
/* click flash: a bright energon pulse ripples across the words, one after another */
.tf-zap .tf-word { animation: tfZap .7s ease-out both; animation-delay: calc(var(--i) * 60ms); }
@keyframes tfZap {
  0% { filter: brightness(1); }
  30% { filter: brightness(1.9) drop-shadow(0 0 18px rgba(103,232,249,.85)); }
  100% { filter: brightness(1); }
}
.tf-emblem { transform: translate(-50%, -50%) scale(calc(0.75 + var(--p) * 0.35)) rotate(calc((1 - var(--p)) * -20deg)); will-change: transform; }
/* Big screens while the switch glides (html.glide-lite, see lockUserScroll): no fade mask over the full-screen section
   (it makes the browser re-blend the whole section every frame), no shard canvas and no glow filter on the horizon */
.glide-lite .tf-sec { -webkit-mask-image: none; mask-image: none; }
.glide-lite .tf-sec canvas { visibility: hidden; }
.glide-lite .tf-hz-line { filter: none; }
/* Every part that moves while EXPLORE (or the way back) assembles the headline sits on its own layer. The section has
   a fade mask, so a part painted into it would make the browser repaint the whole full-screen section on every
   frame of the switch, which on high-resolution screens is millions of pixels per frame. */
.tf-sec .tf-kicker, .tf-sec .tf-stat { will-change: transform, opacity; }
.tf-horizon { will-change: transform; }
.tf-metal { background: linear-gradient(180deg, #ffffff 0%, #e2e8f0 45%, #94a3b8 60%, #e2e8f0 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.tf-gold { background: linear-gradient(180deg, #fff6b8 0%, #fde047 35%, #facc15 60%, #f59e0b 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.tf-hex {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='56' height='100' viewBox='0 0 56 100'%3E%3Cpath d='M28 66L0 50V16L28 0l28 16v34L28 66zm0 0v34' fill='none' stroke='%23facc15' stroke-width='1'/%3E%3C/svg%3E");
  background-size: 56px 100px;
}

/* Click burst: a thin gold ring and energy sparks flying out from the pointer */
.click-burst { position: fixed; left: 0; top: 0; width: 0; height: 0; pointer-events: none; z-index: 9999; }
.click-burst .cb-ring {
  position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 9999px;
  border: 1.5px solid rgba(250,204,21,.9); box-shadow: 0 0 10px rgba(250,204,21,.45);
  animation: cbRing .45s cubic-bezier(.2,.8,.2,1) forwards;
}
.click-burst .cb-spark {
  position: absolute; left: -2.5px; top: -2.5px; width: 5px; height: 5px;
  animation: cbSpark .55s cubic-bezier(.15,.75,.3,1) forwards;
}
.click-burst .cb-spark.cb-shard { left: -3px; top: -3px; width: 6px; height: 6px; transform: rotate(45deg); }
@keyframes cbRing { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.6); opacity: 0; } }
@keyframes cbSpark {
  0% { transform: translate(0, 0) rotate(var(--rot)) scale(1); opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(var(--dx), var(--dy)) rotate(var(--rot)) scale(.4); opacity: 0; }
}

/* Header: transparent at the top, dark glass once scrolled (solid on weak GPUs: no blur over the 3D canvas) */
/* The bar is a layer that slides down from the top edge of the window (and back up when it goes). */
.site-header::before { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  /* nearly opaque instead of a backdrop blur: the 3D scene behind redraws every frame, so a blur would be redone every frame */
  background-color: rgba(3,7,18,.93); border-bottom: 1px solid rgba(51,65,85,.6); box-shadow: 0 8px 24px rgba(0,0,0,.35);
  transform: translateY(-102%); transition: transform .55s cubic-bezier(.22,.8,.24,1); }
.site-header.hdr-solid::before { transform: translateY(0); }
@media (prefers-reduced-motion: reduce) { .site-header::before { transition: none; } }

/* Audio pill equaliser bars */
.eq-bar { transform-origin: bottom; animation: eqBar 0.9s ease-in-out infinite alternate; }
@keyframes eqBar { from { transform: scaleY(0.35); } to { transform: scaleY(1); } }

/* Weaker GPUs: drop effects that force full repaints while things animate over the 3D canvas. */
/* Low tier: the techno-fest top fade stays a fixed length (no mask repaint on every scroll frame),
   glows lose their blur filters, the pass deck dims with opacity instead of a filter, and the
   certificate hologram skips its drop-shadow, flicker and glass blur. */
.tier-low .tf-sec { --fade: 24vh; }
.tier-low .tf-hz-line { filter: none; stroke-width: 2.6; }
.tier-low .tf-hz-core { box-shadow: 0 0 10px 3px rgba(250,204,21,.7); }
.tier-low .pass-card { filter: none !important; transition: transform .4s cubic-bezier(.2,.8,.2,1), opacity .3s ease; }
.tier-low .pass-deck:not(.is-rest) .pass-slot:not(.pass-on) { opacity: .72; }
.tier-low .cert-plate { animation-name: certUnfoldLite; }
@keyframes certUnfoldLite { 0% { transform: scale(.02, .006); opacity: 0; } 12% { opacity: 1; } 48% { transform: scale(1, .006); } 100% { transform: scale(1, 1); } }
.tier-low .backdrop-blur-sm { -webkit-backdrop-filter: none; backdrop-filter: none; }
.tier-low .pv-vault, .tier-low .cert-scan { animation: none; }
.tier-low .prize-trophy, .tier-mid .prize-trophy { filter: none; }
.tier-low .blur-2xl, .tier-low .blur-3xl, .tier-mid .blur-2xl, .tier-mid .blur-3xl { display: none; }
.tier-low .prize-mote { display: none; }
/* (the entry screen's floating dots stay on every tier: 26 small transform/opacity layers cost next to nothing) */
.tier-low .lift-card::after { display: none; }
/* Weak devices: no live background blur anywhere (it re-blurs everything behind it on every scroll frame), and
   the purely decorative endless loops (glows, scan lines, cipher flicker, spinning dials, the footer bulb and T)
   hold still. Moving content (ticker, gallery, sponsor convoy) and cues keep running. */
.tier-low .mp-plate { -webkit-backdrop-filter: none; backdrop-filter: none; }
.tier-low .guest-scan, .tier-low .hud-scan { display: none; }
.tier-low .guest-lock-b, .tier-low .pv-beam, .tier-low .prize-glow, .tier-low .prize-in .tr-3d,
.tier-low .intel-ticks, .tier-low .intel-inner, .tier-low .fb-glass, .tier-low .fb-fil, .tier-low .fb-rays,
.tier-low .ft-t-wl, .tier-low .ft-t-wr, .tier-low .ft-t-st, .tier-low .ft-t-core, .tier-low .ft-t-edge, .tier-low .ft-t-spark,
.tier-low .hud-live { animation: none !important; }

@media (prefers-reduced-motion: reduce) {
  .hero-in, .hud-in, .hud-bar, .hud-flash, .hud-panel-in, .hud-scan,
  .gate-grid, .gate-beam, .gate-ring, .gate-ring-rev, .gate-sheen,
  .gate-rise, .emblem-in, .scene-in, .fade-in,
  .prize-glow, .prize-mote, .prize-sweep, .prize-rise, .prize-plus-on, .prize-heading-sweep,
  .tr-3d, .tr-cup, .tr-base, .tr-stem, .tr-hL, .tr-hR, .tr-star, .tr-sparks, .eq-bar { animation: none !important; }
  .click-burst { display: none; }
  .pv-vault, .pv-conduit i { animation: none; }
  .tf-zap .tf-word { animation: none; }
  .prize-trophy, .prize-rise, .prize-plus, .tr-cup, .tr-base, .tr-stem, .tr-hL, .tr-hR, .tr-star { opacity: 1 !important; transform: none !important; }
  .tr-sparks { display: none; }
  .lift-card:hover, .stat-tile:hover { transform: none; }
  .gate-mote, .gate-sheen { display: none; }
  .hud-flash { opacity: 0; }
  .gate-emblem, .gate-emblem:hover, .gate-emblem:active { transform: none; }
}
`;

/* ===================== COUNTDOWN ===================== */
// Its own component so the per-second tick re-renders only these digits, not the whole page.
const computeLeft = () => {
  const diff = EVENT_DATE.getTime() - Date.now();
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0 };
  return {
    days: Math.floor(diff / 86400000),
    hours: Math.floor(diff / 3600000) % 24,
    minutes: Math.floor(diff / 60000) % 60,
    seconds: Math.floor(diff / 1000) % 60
  };
};

function Countdown() {
  const [timeLeft, setTimeLeft] = useState(computeLeft);
  useEffect(() => {
    const id = setInterval(() => setTimeLeft(computeLeft()), 1000);
    return () => clearInterval(id);
  }, []);
  // Plain, widely tracked white figures separated by colons, labels underneath.
  return (
    <div className="pt-4 mx-auto pointer-events-auto flex items-start justify-center gap-3 sm:gap-6 text-white" style={{ textShadow: '0 2px 18px rgba(0,0,0,.65)' }}>
      {[
        { label: 'DAYS', val: timeLeft.days },
        { label: 'HOURS', val: timeLeft.hours },
        { label: 'MINUTES', val: timeLeft.minutes },
        { label: 'SECONDS', val: timeLeft.seconds }
      ].map((item, i) => (
        <React.Fragment key={item.label}>
          {i > 0 && (
            <span className="font-sans font-semibold leading-none text-slate-300/80" style={{ fontSize: 'clamp(1.6rem, min(5.5vw, 6.4vh), 3.25rem)' }}>:</span>
          )}
          <div className="flex flex-col items-center">
            <span
              className="font-sans font-semibold leading-none tabular-nums"
              style={{ fontSize: 'clamp(1.6rem, min(5.5vw, 6.4vh), 3.25rem)', letterSpacing: '0.28em', marginRight: '-0.28em' }}
            >
              {String(item.val).padStart(2, '0')}
            </span>
            <span className="mt-3 font-sans font-bold text-[9px] sm:text-xs text-slate-200" style={{ letterSpacing: '0.3em', marginRight: '-0.3em' }}>
              {item.label}
            </span>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

/* The techno-fest page's sections take no props that change when the page switches (hero <-> techno-fest), so they
   are memoised: the switch re-renders the app, and re-rendering every section with it made the frame where the glide
   lands take long enough to stutter on big screens. */
const PrizePoolSectionMemo = React.memo(PrizePoolSection as React.ComponentType<any>) as React.ComponentType<any>;
const TimelineSectionMemo = React.memo(TimelineSection as React.ComponentType<any>) as React.ComponentType<any>;
const GuestsSectionMemo = React.memo(GuestsSection as React.ComponentType<any>) as React.ComponentType<any>;
const SponsorsSectionMemo = React.memo(SponsorsSection as React.ComponentType<any>) as React.ComponentType<any>;
const GallerySectionMemo = React.memo(GallerySection as React.ComponentType<any>) as React.ComponentType<any>;
const FaqSectionMemo = React.memo(FaqSection as React.ComponentType<any>) as React.ComponentType<any>;
const ContactSectionMemo = React.memo(ContactSection as React.ComponentType<any>) as React.ComponentType<any>;
const TechnoFestSectionMemo = React.memo(TechnoFestSection as React.ComponentType<any>) as React.ComponentType<any>;
const FactTapeMemo = React.memo(FactTape as React.ComponentType<any>) as React.ComponentType<any>;

/* ===================== SUB-PAGES (certificate, my pass) ===================== */
// Each lives at its own hash so Back/Forward and shared links work.
type SubPage = 'certificate' | 'mypass' | 'food' | null;
const subPageFromHash = (): SubPage => {
  const h = window.location.hash;
  if (h.startsWith('#certificate')) return 'certificate';
  if (h === '#food') return 'food';
  if (h === '#mypass') return 'mypass';
  return null;
};
// Leader pages have their own address too (#bumblebee …), so Back / Forward and shared links reach them.
const heroFromHash = (): string | null => {
  const k = window.location.hash.slice(1).toLowerCase();
  return HEROES.some((h) => h.key === k) ? k : null;
};

// Every event across the four arenas, for certificate titles.
const ALL_EVENTS = HEROES.flatMap((h) => h.events.map((ev) => ({ ...ev, heroName: h.name, theme: h.theme })));

// Certificates unlock once the fest is over: Feb 7, 2027, 12:00 AM India time, the same moment for every
// visitor whatever their time zone (the server enforces the same date). On the dev server, add ?certdemo
// to the URL to preview them early.
const CERTIFICATES_OPEN = new Date('2027-02-07T00:00:00+05:30');
const certificatesOpen = () =>
  (import.meta.env.DEV && new URLSearchParams(window.location.search).has('certdemo')) || Date.now() >= CERTIFICATES_OPEN.getTime();

const loadImage = (src: string) => new Promise<HTMLImageElement | null>((res) => {
  const im = new Image();
  im.onload = () => res(im);
  im.onerror = () => res(null);
  im.src = src;
});

// The built-in certificate (used for an event with no uploaded design), on a 2000×1414 canvas (A4 landscape
// ratio). Like the uploaded designs, it prints only the participant's name.
async function drawCertificate(name: string) {
  const W = 2000, H = 1414;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  await Promise.all([
    "900 120px 'Archivo'", "400 40px 'Inter'", "700 40px 'Inter'", "600 30px 'IBM Plex Mono'"
  ].map((f) => document.fonts?.load(f).catch(() => undefined)));
  const [logo, kpr, acmw, nexora] = await Promise.all(
    ['assets/logo-hd.webp', 'assets/kpr-hd.png', 'assets/acmw.png', 'assets/nexora.png'].map((f) => loadImage(BASE + f))
  );
  const stretch = (v: 'expanded' | 'normal') => { g.fontStretch = v; };
  const spaced = (px: number) => { g.letterSpacing = `${px}px`; };
  // Shrinks a font size until the text fits the given width.
  const fit = (text: string, weight: number, family: string, start: number, min: number, maxW: number) => {
    let size = start;
    g.font = `${weight} ${size}px ${family}`;
    while (g.measureText(text).width > maxW && size > min) {
      size -= 2;
      g.font = `${weight} ${size}px ${family}`;
    }
  };

  // Background: deep navy with a warm glow behind the name.
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a1226');
  bg.addColorStop(1, '#03060f');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W / 2, H * 0.55, 40, W / 2, H * 0.55, 900);
  glow.addColorStop(0, 'rgba(250,204,21,0.16)');
  glow.addColorStop(1, 'rgba(250,204,21,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  // Double gold frame with corner brackets.
  g.strokeStyle = '#facc15';
  g.lineWidth = 6;
  g.strokeRect(50, 50, W - 100, H - 100);
  g.strokeStyle = 'rgba(250,204,21,0.45)';
  g.lineWidth = 2;
  g.strokeRect(74, 74, W - 148, H - 148);
  g.strokeStyle = '#facc15';
  g.lineWidth = 6;
  ([[50, 50, 1, 1], [W - 50, 50, -1, 1], [50, H - 50, 1, -1], [W - 50, H - 50, -1, -1]] as const).forEach(([x, y, sx, sy]) => {
    g.beginPath();
    g.moveTo(x + sx * 110, y + sy * 26);
    g.lineTo(x + sx * 26, y + sy * 26);
    g.lineTo(x + sx * 26, y + sy * 110);
    g.stroke();
  });

  // Header logos: fest insignia left, KPR right.
  if (logo) g.drawImage(logo, 150, 120, 170, 170);
  if (kpr) {
    const h = 130, w = (kpr.naturalWidth / kpr.naturalHeight) * h;
    g.drawImage(kpr, W - 150 - w, 140, w, h);
  }

  // Wordmark: white OPTIMUS, gold '27.
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  stretch('expanded');
  spaced(4);
  g.font = "900 96px 'Archivo', sans-serif";
  const word = 'OPTIMUS ', year = "'27";
  const ww = g.measureText(word).width, yw = g.measureText(year).width;
  const x0 = W / 2 - (ww + yw) / 2;
  g.fillStyle = '#e2e8f0';
  g.fillText(word, x0, 260);
  g.fillStyle = '#facc15';
  g.fillText(year, x0 + ww, 260);
  g.textAlign = 'center';
  stretch('normal');
  spaced(14);
  g.font = "600 26px 'IBM Plex Mono', monospace";
  g.fillStyle = '#94a3b8';
  g.fillText('NATIONAL LEVEL TECHNO FEST', W / 2, 320);

  // Title
  spaced(18);
  g.font = "700 46px 'Inter', sans-serif";
  g.fillStyle = '#facc15';
  g.fillText('CERTIFICATE OF PARTICIPATION', W / 2, 450);
  g.strokeStyle = 'rgba(250,204,21,0.5)';
  g.lineWidth = 2;
  g.beginPath(); g.moveTo(W / 2 - 330, 485); g.lineTo(W / 2 + 330, 485); g.stroke();

  spaced(2);
  g.font = "400 34px 'Inter', sans-serif";
  g.fillStyle = '#cbd5e1';
  g.fillText('This is to certify that', W / 2, 570);

  // Name, shrunk to fit long names.
  stretch('expanded');
  spaced(3);
  fit(name, 900, "'Archivo', sans-serif", 110, 48, W - 420);
  g.fillStyle = '#ffffff';
  g.fillText(name, W / 2, 700);
  stretch('normal');
  g.strokeStyle = 'rgba(148,163,184,0.5)';
  g.beginPath(); g.moveTo(W / 2 - 520, 740); g.lineTo(W / 2 + 520, 740); g.stroke();

  spaced(1);
  g.font = "400 34px 'Inter', sans-serif";
  g.fillStyle = '#cbd5e1';
  g.fillText("has participated in OPTIMUS '27, the National Level Techno Fest held at KPR Institute of", W / 2, 860);
  g.fillText('Engineering and Technology, Coimbatore, on 5 – 6 February 2027.', W / 2, 912);

  // Signature lines
  spaced(6);
  g.font = "600 24px 'IBM Plex Mono', monospace";
  g.fillStyle = '#94a3b8';
  g.strokeStyle = 'rgba(148,163,184,0.6)';
  ([[W * 0.22, 'FACULTY COORDINATOR'], [W * 0.78, 'PRINCIPAL']] as const).forEach(([sx, label]) => {
    g.beginPath(); g.moveTo(sx - 200, 1190); g.lineTo(sx + 200, 1190); g.stroke();
    g.fillText(label, sx, 1232);
  });

  // Sponsors, bottom centre
  spaced(10);
  g.font = "600 20px 'IBM Plex Mono', monospace";
  g.fillStyle = '#67e8f9';
  g.fillText('PRESENTED BY', W / 2, 1185);
  const sh = 64;
  const aw = acmw ? (acmw.naturalWidth / acmw.naturalHeight) * sh : 0;
  const nw = nexora ? (nexora.naturalWidth / nexora.naturalHeight) * sh : 0;
  const gap = acmw && nexora ? 40 : 0;
  let lx = W / 2 - (aw + gap + nw) / 2;
  if (acmw) { g.drawImage(acmw, lx, 1210, aw, sh); lx += aw + gap; }
  if (nexora) g.drawImage(nexora, lx, 1210, nw, sh);
  spaced(0);
  return cv;
}

const DemoNote = ({ children }: { children: React.ReactNode }) => (
  <p className="max-w-xl mx-auto mt-6 rounded-xl border border-dashed border-slate-700 bg-slate-950/70 px-4 py-3 text-[11px] font-mono text-slate-400 text-center">
    DEMO · {children}
  </p>
);

type CertResult = { eventId: string; title: string; arena: string; url: string; pdf: string; file: string };

// Certificate page backdrop — "Autobot records": a blueprint grid, a projector beam rising from below
// and HUD corner brackets. Fixed behind the page content (and over the 3D scene). The certificate itself
// is CertFrame, which holds the page content.
function CertBackdrop() {
  useEffect(() => {
    sceneGate.page = true;
    return () => { sceneGate.page = false; };
  }, []);
  return (
    <div className="fixed inset-0 -z-10 pointer-events-none overflow-hidden" aria-hidden="true">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_75%_60%_at_50%_38%,#0b2442_0%,#060e1e_55%,#03050b_100%)]" />
      <div className="cert-grid absolute inset-0" />
      {/* Projector beam rising from the console below the form */}
      <div className="cert-beam absolute left-1/2 bottom-0 w-[min(140vw,1200px)] h-[78%]" />
      {/* HUD corner brackets */}
      {[
        'top-24 left-4 sm:left-8 border-t-2 border-l-2',
        'top-24 right-4 sm:right-8 border-t-2 border-r-2',
        'bottom-6 left-4 sm:left-8 border-b-2 border-l-2',
        'bottom-6 right-4 sm:right-8 border-b-2 border-r-2'
      ].map((c) => (
        <span key={c} className={`cert-corner absolute w-12 h-12 sm:w-20 sm:h-20 border-cyan-400/45 ${c}`} />
      ))}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_85%_70%_at_50%_45%,transparent_40%,rgba(3,5,11,.75)_100%)]" />
    </div>
  );
}

// The page content sits inside a holographic certificate: notched cyan border, an inner dashed rule,
// gold corner filigree, a scan line, and a signature / seal row at the foot. On entry it unfolds from
// its centre — a bright line opens sideways, then the sheet opens up and down — and the content
// rises in after it.
function CertFrame({ children }: { children: React.ReactNode }) {
  const signature = (d: string, role: string) => (
    <div className="flex-1 min-w-0 max-w-[13rem] text-center">
      <svg viewBox="0 0 200 40" className="w-full h-8 sm:h-10 lg:h-7" fill="none" aria-hidden="true">
        <path d={d} stroke="rgba(165,243,252,.75)" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <div className="h-px bg-cyan-300/50" />
      <p className="mt-1.5 text-[9px] sm:text-[10px] font-mono font-bold tracking-[0.25em] text-cyan-200/80">{role}</p>
    </div>
  );
  return (
    <div className="cert-plate relative mt-6 lg:mt-0">
      <div className="cert-plate-in relative overflow-hidden px-5 sm:px-12 lg:px-16 pt-10 sm:pt-12 lg:pt-7 pb-8 sm:pb-10 lg:pb-5">
        {['top-3 left-3 border-t-2 border-l-2', 'top-3 right-3 border-t-2 border-r-2', 'bottom-3 left-3 border-b-2 border-l-2', 'bottom-3 right-3 border-b-2 border-r-2'].map((c) => (
          <span key={c} className={`absolute w-8 h-8 sm:w-12 sm:h-12 border-amber-400/70 pointer-events-none ${c}`} aria-hidden="true" />
        ))}
        <span className="cert-scan" aria-hidden="true" />
        <div className="relative">{children}</div>
        {/* Signatures and the seal, like the foot of a printed certificate */}
        <div className="cert-in relative mt-8 sm:mt-10 lg:mt-5 flex items-end justify-between gap-3 sm:gap-8" style={{ animationDelay: '.7s' }} aria-hidden="true">
          {signature('M10 30 C30 8 45 34 62 18 S92 10 104 24 S140 28 150 14 S180 20 190 26', 'FEST CONVENOR')}
          <div className="relative shrink-0 w-20 h-20 sm:w-24 sm:h-24 lg:w-16 lg:h-16 rounded-full border-2 border-amber-400/70 flex items-center justify-center">
            <span className="absolute inset-1.5 rounded-full border border-dashed border-amber-300/50" />
            <img src={BASE + 'assets/logo-hd.webp'} alt="" className="w-11 h-11 sm:w-14 sm:h-14 lg:w-10 lg:h-10 object-contain opacity-80" />
          </div>
          {signature('M12 26 C26 12 40 30 56 20 S80 6 98 22 C110 32 128 10 146 20 S176 28 188 16', 'PRINCIPAL · KPRIET')}
        </div>
      </div>
    </div>
  );
}

function CertificatePage({ profile, onMyPass }: { profile: Profile | null; onMyPass: () => void }) {
  const [optimusId, setOptimusId] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<null | 'locked' | 'none'>(null);
  // missed = booked events the person was never scanned at: no certificate, and the page says so.
  const [results, setResults] = useState<{ name: string; id: string; certs: CertResult[]; missed: { id: string; title: string; arena: string }[]; allPdf: string | null } | null>(null);
  const [onResults, setOnResults] = useState(false);
  // Details checked by the server, waiting for the feedback form before the certificates are issued.
  const [pending, setPending] = useState<CertificateClaim | null>(null);
  const [fb, setFb] = useState<Omit<FeedbackAnswers, 'recommend'> & { recommend: FeedbackAnswers['recommend'] | '' }>(
    { rating: 0, bestEvent: '', liked: '', improve: '', recommend: '' });

  useEffect(() => () => {
    results?.certs.forEach((c) => { URL.revokeObjectURL(c.url); URL.revokeObjectURL(c.pdf); });
    if (results?.allPdf) URL.revokeObjectURL(results.allPdf);
  }, [results]);
  // The results view is its own history entry (#certificate/results): Back returns to the form.
  useEffect(() => {
    if (window.location.hash === '#certificate/results') history.replaceState(null, '', '#certificate');
    // Results stay in memory, so Back shows the form and Forward shows them again.
    const onPop = () => setOnResults(window.location.hash === '#certificate/results');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  type CertEvent = { id: string; title: string; heroName: string };
  type Tpl = { img: HTMLImageElement; layout: CertLayout } | null;
  const find = (eid: string) => ALL_EVENTS.find((ev) => ev.id === eid);

  // Draws every certificate (the event's uploaded design, or the built-in one) and makes the PDFs.
  const render = async (id: string, nm: string, events: CertEvent[], tpls: Tpl[], missed: { id: string; title: string; arena: string }[] = []) => {
    try {
      const certs: CertResult[] = [];
      const pages: CertPage[] = [];
      for (let i = 0; i < events.length; i++) {
        const ev = events[i], t = tpls[i];
        const cv = t ? await drawOnTemplate(t.img, t.layout, { name: nm }) : await drawCertificate(nm);
        // Encoded once: the preview image, this event's PDF and the all-in-one PDF share the bytes.
        const page = await certificatePage(cv);
        pages.push(page);
        const url = URL.createObjectURL(new Blob([page.jpeg], { type: 'image/jpeg' }));
        const pdf = URL.createObjectURL(certificatesPdf([page], `OPTIMUS 27 - ${ev.title} - ${nm}`));
        certs.push({ eventId: ev.id, title: ev.title, arena: ev.heroName, url, pdf, file: `OPTIMUS27-${id}-${ev.id}.pdf` });
      }
      const allPdf = pages.length > 1 ? URL.createObjectURL(certificatesPdf(pages, `OPTIMUS 27 certificates - ${nm}`)) : null;
      setResults({ name: nm, id, certs, missed, allPdf });
      setOnResults(true);
      history.pushState(null, '', '#certificate/results');
      window.scrollTo({ top: 0 });
    } catch {
      window.alert('Sorry, the certificates could not be created on this browser. Please try another browser.');
    }
  };

  // A claim the server has cleared (details verified, feedback sent): fetch each event's design and draw.
  const issue = async (claim: CertificateClaim) => {
    // Titles as shown on the site (admin edits included), falling back to the server's.
    const events = claim.events.map((e) => {
      const ev = find(e.event_id);
      return { id: e.event_id, title: ev?.title ?? e.title.toUpperCase(), heroName: ev?.heroName ?? '' };
    });
    if (!events.length) {
      setNotice('none');
      return;
    }
    const tpls = await Promise.all(events.map((ev) => fetchCertificateTemplate(ev.id)
      .then(async (t) => (t?.image ? { img: await loadImg(t.image), layout: cleanLayout(t.layout) } : null))
      .catch(() => null)));
    await render(claim.optimus_id, claim.name, events, tpls);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!certificatesOpen()) {
      setNotice('locked');
      return;
    }
    const id = optimusId.trim().toUpperCase();
    const nm = normalizeName(name);
    if (!isOptimusId(id)) {
      window.alert('Please enter a valid Optimus ID, e.g. OPT27-4821.');
      return;
    }
    if (!nm) {
      window.alert('Please enter your full name.');
      return;
    }
    if (!isCapsName(nm)) {
      window.alert('Name must be in CAPITAL LETTERS only (for example: JOSEPH VIJAY).');
      return;
    }
    if (BACKEND_ENABLED) {
      // The server checks the ID and name belong to the same person and which passes they hold. Certificates
      // come after the feedback form.
      setBusy(true);
      try {
        const claim = await claimCertificates(id, nm);
        if (!claim.passes.length) setNotice('none');
        else if (!claim.feedback_done) {
          setPending(claim);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else await issue(claim);
      } catch (err) {
        window.alert(backendError(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    const owner = findProfile(id);
    if (owner && owner.name !== nm) {
      window.alert('This name does not match the name registered for this Optimus ID.');
      return;
    }
    const attended = attendedEvents(id).map(find).filter((ev): ev is (typeof ALL_EVENTS)[number] => !!ev);
    if (!attended.length) {
      setNotice('none');
      return;
    }
    setBusy(true);
    await render(id, nm, attended, attended.map(() => null));
    setBusy(false);
  };

  const feedbackComplete = !!fb.rating && !!fb.bestEvent && !!fb.liked.trim() && !!fb.improve.trim() && !!fb.recommend;

  const sendFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pending) return;
    // Every question must be answered before the certificates are made (the server checks the same).
    if (!fb.rating) { window.alert('Please rate OPTIMUS \'27 from 1 to 5 stars.'); return; }
    if (!fb.bestEvent) { window.alert('Please pick your favourite event.'); return; }
    if (!fb.liked.trim()) { window.alert('Please tell us what you liked most.'); return; }
    if (!fb.improve.trim()) { window.alert('Please tell us what we can do better.'); return; }
    if (!fb.recommend) { window.alert('Please say whether you would recommend OPTIMUS to a friend.'); return; }
    setBusy(true);
    try {
      const claim = await submitFeedback(pending.optimus_id, pending.name, { ...fb, liked: fb.liked.trim(), improve: fb.improve.trim(), recommend: fb.recommend });
      setPending(null);
      await issue(claim);
    } catch (err) {
      window.alert(backendError(err));
    } finally {
      setBusy(false);
    }
  };

  if (results && onResults) {
    return (
      <section className="min-h-[calc(100vh-5rem)] px-4 sm:px-6 lg:px-8 pt-8 pb-28 sm:py-14 max-w-6xl mx-auto">
        <CertBackdrop />
        <div className="text-center max-w-2xl mx-auto mt-8 mb-10 space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md text-xs font-mono font-bold border bg-amber-500/80 text-white border-amber-300">
            <Award className="w-3.5 h-3.5" /> {BACKEND_ENABLED ? 'DETAILS VERIFIED' : 'ATTENDANCE VERIFIED'}
          </div>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight uppercase bg-clip-text text-transparent bg-gradient-to-r from-white via-cyan-200 to-cyan-400">
            Your Certificates
          </h1>
          <p className="text-slate-300 text-sm sm:text-base">
            <span className="font-bold text-white">{results.name}</span> · <span className="font-mono">{results.id}</span> · {results.certs.length} certificate{results.certs.length === 1 ? '' : 's'}
          </p>
          {results.allPdf && (
            <a
              href={results.allPdf}
              download={`OPTIMUS27-${results.id}-certificates.pdf`}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 text-black text-[11px] font-black tracking-widest"
            >
              <Download className="w-4 h-4" /> DOWNLOAD ALL ({results.certs.length}) AS ONE PDF
            </a>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {results.certs.map((c) => (
            <div key={c.eventId} className="rounded-3xl tf-plate bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-4">
              <img src={c.url} alt={`Certificate for ${c.title}`} className="w-full rounded-xl border border-slate-800" />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-black tracking-wide text-white truncate">{c.title}</p>
                  <p className="text-[11px] font-mono tracking-widest text-slate-400">{c.arena} ARENA</p>
                </div>
                <a
                  href={c.pdf}
                  download={c.file}
                  className="shrink-0 inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 text-black text-[11px] font-black tracking-widest"
                >
                  <Download className="w-4 h-4" /> DOWNLOAD PDF
                </a>
              </div>
            </div>
          ))}
          {results.missed.map((m) => (
            <div key={m.id} className="rounded-3xl tf-plate bg-slate-900/70 border border-rose-500/30 p-5 flex items-center gap-4">
              <div className="shrink-0 w-12 h-12 rounded-2xl border border-rose-500/40 bg-rose-500/10 text-rose-300 flex items-center justify-center"><X className="w-6 h-6" /></div>
              <div className="min-w-0">
                <p className="text-sm font-black tracking-wide text-white truncate">{m.title}</p>
                <p className="text-[11px] font-mono tracking-widest text-slate-400">{m.arena} ARENA</p>
                <p className="mt-1 text-sm text-rose-300">You didn't attend this event, so no certificate can be issued.</p>
              </div>
            </div>
          ))}
        </div>
        {IDENTITY_DEMO && !BACKEND_ENABLED && <DemoNote>Attendance shown here is sample data until the QR attendance backend is connected.</DemoNote>}
      </section>
    );
  }

  return (
    <section className="min-h-[calc(100vh-5rem)] px-4 sm:px-6 lg:px-8 pt-8 pb-28 sm:py-14 lg:py-2 lg:min-h-[calc(100dvh-5rem)] lg:flex lg:flex-col lg:justify-center max-w-5xl mx-auto">
      <CertBackdrop />

      <CertFrame>
      <div className="text-center max-w-2xl mx-auto mb-8 sm:mb-10 lg:mb-5 space-y-3 lg:space-y-2">
        {/* same label as FEST PASSES: gold hazard hatches either side */}
        <div className="cert-in inline-flex items-center gap-3 sm:gap-4" style={{ animationDelay: '.32s' }}>
          <span className="pass-hatch" style={{ ['--c' as string]: '#facc15' }} aria-hidden="true" />
          <span className="lead-label text-xs sm:text-sm">Participation certificate</span>
          <span className="pass-hatch lead-hatch-r" style={{ ['--c' as string]: '#facc15' }} aria-hidden="true" />
        </div>
        <h1 className="cert-in text-4xl sm:text-6xl lg:text-5xl font-black tracking-tight uppercase bg-clip-text text-transparent bg-gradient-to-r from-white via-cyan-200 to-cyan-400" style={{ animationDelay: '.4s' }}>
          {pending ? 'Quick Feedback' : 'Get Your Certificate'}
        </h1>
        <p className="cert-in text-slate-300 text-sm sm:text-base" style={{ animationDelay: '.48s' }}>
          {pending
            ? 'Your details are verified. Tell us how OPTIMUS \'27 went, and your certificates are ready as PDFs right after.'
            : 'Enter your Optimus ID and your full name in capital letters, exactly as registered. After a short feedback form you get a PDF certificate for every event of your pass.'}
        </p>
      </div>

      {pending ? (
      <form onSubmit={sendFeedback} noValidate className="max-w-xl mx-auto rounded-3xl tf-plate bg-slate-950/85 border border-cyan-400/30 shadow-[0_30px_80px_-30px_rgba(34,211,238,.35)] p-6 sm:p-8 space-y-5">
        <div className="p-4 rounded-2xl tf-plate tf-plate-sm bg-slate-950 border border-emerald-500/40 text-center">
          <p className="text-[10px] font-mono tracking-widest text-emerald-400">VERIFIED PARTICIPANT</p>
          <p className="text-lg font-black tracking-wide text-white">{pending.name}</p>
          <p className="text-xs font-mono text-amber-300">{pending.optimus_id} · {pending.passes.map((p) => PASSES.find((x) => x.id === p)?.name ?? p).join(' + ')}</p>
        </div>
        <fieldset>
          <legend className="text-xs font-mono font-bold tracking-widest text-slate-400 mb-1.5">OVERALL, HOW WAS OPTIMUS '27? <span className="text-rose-400">*</span></legend>
          <div className="flex gap-2" role="radiogroup">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={fb.rating === n}
                aria-label={`${n} star${n === 1 ? '' : 's'}`}
                onClick={() => setFb((f) => ({ ...f, rating: n }))}
                className={`flex-1 py-2.5 rounded-xl border text-2xl leading-none ${n <= fb.rating ? 'border-amber-400/70 bg-amber-400/15 text-amber-300' : 'border-slate-800 bg-slate-950 text-slate-600 hover:text-slate-400'}`}
              >
                ★
              </button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="fb-best" className="text-xs font-mono font-bold tracking-widest text-slate-400 block mb-1.5">FAVOURITE EVENT <span className="text-rose-400">*</span></label>
          <select
            id="fb-best"
            value={fb.bestEvent}
            onChange={(e) => setFb((f) => ({ ...f, bestEvent: e.target.value }))}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-cyan-400"
          >
            <option value="" disabled>Choose an event</option>
            {ALL_EVENTS.map((ev) => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="fb-liked" className="text-xs font-mono font-bold tracking-widest text-slate-400 block mb-1.5">WHAT DID YOU LIKE MOST? <span className="text-rose-400">*</span></label>
          <textarea id="fb-liked" rows={3} maxLength={1000} required value={fb.liked} onChange={(e) => setFb((f) => ({ ...f, liked: e.target.value }))}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-cyan-400" />
        </div>
        <div>
          <label htmlFor="fb-improve" className="text-xs font-mono font-bold tracking-widest text-slate-400 block mb-1.5">WHAT CAN WE DO BETTER? <span className="text-rose-400">*</span></label>
          <textarea id="fb-improve" rows={3} maxLength={1000} required value={fb.improve} onChange={(e) => setFb((f) => ({ ...f, improve: e.target.value }))}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-cyan-400" />
        </div>
        <fieldset>
          <legend className="text-xs font-mono font-bold tracking-widest text-slate-400 mb-1.5">WOULD YOU RECOMMEND OPTIMUS TO A FRIEND? <span className="text-rose-400">*</span></legend>
          <div className="grid grid-cols-3 gap-2">
            {(['yes', 'maybe', 'no'] as const).map((v) => (
              <label key={v} className={`text-center py-2.5 rounded-xl border text-xs font-mono font-bold tracking-widest cursor-pointer ${fb.recommend === v ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200' : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'}`}>
                <input type="radio" name="fb-recommend" value={v} checked={fb.recommend === v} onChange={() => setFb((f) => ({ ...f, recommend: v }))} className="sr-only" />
                {v.toUpperCase()}
              </label>
            ))}
          </div>
        </fieldset>
        <button
          type="submit"
          disabled={busy || !feedbackComplete}
          className="w-full py-4 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-black text-xs font-black tracking-widest flex items-center justify-center gap-2 disabled:opacity-60"
        >
          <Award className="w-4 h-4" /> {busy ? 'CREATING CERTIFICATES…' : feedbackComplete ? 'SUBMIT & GET CERTIFICATES' : 'ANSWER ALL QUESTIONS TO CONTINUE'}
        </button>
        <button type="button" onClick={() => setPending(null)} disabled={busy} className="w-full text-xs font-mono text-slate-400 hover:text-white">
          Not you? Change the details
        </button>
      </form>
      ) : (
      <form onSubmit={submit} noValidate className="cert-in max-w-xl lg:max-w-2xl mx-auto rounded-3xl tf-plate bg-slate-950/85 border border-cyan-400/30 shadow-[0_30px_80px_-30px_rgba(34,211,238,.35)] p-6 sm:p-8 lg:p-5 space-y-5 lg:space-y-4" style={{ animationDelay: '.56s' }}>
        <div className="grid gap-5 lg:gap-4 lg:grid-cols-2">
        <div>
          <label htmlFor="cert-id" className="text-xs font-mono font-bold tracking-widest text-slate-400 block mb-1.5">OPTIMUS ID</label>
          <input
            id="cert-id"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. OPT27-4821"
            autoCapitalize="characters"
            value={optimusId}
            onChange={(e) => setOptimusId(e.target.value.toUpperCase())}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm font-mono tracking-wider focus:outline-none focus:border-cyan-400"
          />
        </div>
        <div>
          <label htmlFor="cert-name" className="text-xs font-mono font-bold tracking-widest text-slate-400 block mb-1.5">NAME (CAPITAL LETTERS ONLY)</label>
          <input
            id="cert-name"
            type="text"
            autoComplete="name"
            placeholder="e.g. JOSEPH VIJAY"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm tracking-wide focus:outline-none focus:border-cyan-400"
          />
        </div>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="tfb tfb-gold w-full py-4 lg:py-3.5 text-xs tracking-[0.2em] disabled:opacity-60"
        >
          <Award className="w-4 h-4" /> {busy ? 'CREATING CERTIFICATES…' : 'GET CERTIFICATE'}
        </button>
        {notice === 'locked' && (
          <div role="status" className="rounded-2xl tf-plate tf-plate-sm border border-amber-500/40 bg-amber-500/10 px-5 py-4 lg:py-2.5 text-center space-y-1.5 lg:space-y-1">
            <p className="text-sm font-black tracking-widest text-amber-300">CERTIFICATES OPEN AFTER THE EVENT</p>
            <p className="text-sm lg:text-xs text-slate-300">
              Participate in OPTIMUS '27 on Feb 5 – 6, 2027, then come back here after the fest to get your certificate.
            </p>
          </div>
        )}
        {notice === 'none' && (
          <div role="status" className="rounded-2xl tf-plate tf-plate-sm border border-rose-500/40 bg-rose-500/10 px-5 py-4 lg:py-2.5 text-center space-y-1.5 lg:space-y-1">
            <p className="text-sm font-black tracking-widest text-rose-300">{BACKEND_ENABLED ? 'NO PASS FOUND' : 'NO ATTENDANCE FOUND'}</p>
            <p className="text-sm lg:text-xs text-slate-300">
              {BACKEND_ENABLED
                ? 'This Optimus ID has no registered pass, so there are no certificates. Contact the organisers if this looks wrong.'
                : 'Certificates are issued only for events where your QR was scanned. Contact the organisers if this looks wrong.'}
            </p>
          </div>
        )}
      </form>
      )}
      </CertFrame>
    </section>
  );
}

// Gate check-in per day and every booked event with its attendance, in the fest's own colours:
// energon green once you are in, amber while you are still to be scanned.
function PassStatus({ data }: { data: MyPassData | null }) {
  if (!data) return <p className="text-xs font-mono text-slate-500">Loading your bookings…</p>;
  if (!data.passes.length) {
    return <p className="text-sm text-slate-300">You have not registered for a pass yet. Pick one in <span className="font-bold text-white">FEST PASSES</span> to book your events.</p>;
  }
  const chip = (ok: boolean, yes: string, no: string) => (
    <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono font-bold tracking-widest border ${ok ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' : 'bg-amber-500/10 text-amber-300 border-amber-500/30'}`}>
      {ok ? yes : no}
    </span>
  );
  const days = [...new Set(data.events.map((e) => e.day))].sort();
  return (
    <div className="text-left space-y-4">
      {days.map((day) => (
        <div key={day} className="rounded-2xl tf-plate tf-plate-sm bg-slate-950 border border-slate-800 overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-slate-900 border-b border-slate-800">
            <span className="text-xs font-mono font-black tracking-widest text-white">DAY {day + 1} · {FEST_DAYS[day]}</span>
            {chip(data.entryDays.includes(day), 'AT THE FEST', 'GATE CHECK-IN PENDING')}
          </div>
          <ul className="divide-y divide-slate-800/80">
            {data.events.filter((e) => e.day === day).map((e) => (
              <li key={e.eventId} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-100 truncate">{eventTitle(e.eventId)}</span>
                  <span className="block text-[10px] font-mono tracking-widest text-slate-500">{KIND_LABEL[EVENT_SCHEDULE[e.eventId]?.kind ?? 'nontech'].toUpperCase()}</span>
                </span>
                {chip(e.attended, 'ATTENDED', 'BOOKED')}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}


// The Google "G" in its own colours, on a small white chamfered badge, for the sign-in key.
const GoogleMark = () => (
  <span className="g-badge" aria-hidden="true">
    <svg viewBox="0 0 48 48" className="w-[18px] h-[18px]">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  </span>
);

function MyPassPage({ profile, onProfile, authUser, authReady }: {
  profile: Profile | null; onProfile: (p: Profile | null) => void;
  authUser: AuthUser | null; authReady: boolean;
}) {
  const [form, setForm] = useState({ name: '', email: '', phone: '', college: '' });
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  // Only accounts the server says may scan (admins, the staff list, and Optimus IDs an admin gave attendance-portal access)
  // get the shortcuts below. Every other participant gets null and never sees them.
  const [staff, setStaff] = useState<StaffInfo | null>(null);
  useEffect(() => {
    if (!BACKEND_ENABLED || !profile || !authUser) { setStaff(null); return; }
    let stop = false;
    fetchMyStaff().then((s) => { if (!stop) setStaff(s); }, () => { if (!stop) setStaff(null); });
    return () => { stop = true; };
  }, [authUser?.email, profile?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const googleSignIn = () => {
    setBusy(true);
    signInWithGoogle(remember).catch((err) => window.alert(backendError(err))).finally(() => setBusy(false));
  };
  // The QR never changes, so it is kept on the device until sign-out: My Pass shows it the moment the page
  // opens, and it keeps working with no connection at all.
  const [qr, setQr] = useState(() => (BACKEND_ENABLED ? cachedQr() : ''));
  const [myPass, setMyPass] = useState<MyPassData | null>(null);
  useEffect(() => {
    if (!profile) { if (!BACKEND_ENABLED) setQr(''); setMyPass(null); return; }
    const draw = (text: string) =>
      QRCode.toDataURL(text, { width: 480, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#020617', light: '#ffffff' } });
    if (!BACKEND_ENABLED) {
      draw(qrPayload(profile)).then(setQr, () => setQr(''));
      return;
    }
    // One permanent QR, signed by the server: fetched when My Pass opens (until it arrives, or with no connection,
    // the saved copy is shown and still scans). Booked events and attendance refresh so a scan shows up.
    let stop = false;
    let retry = 0;
    const loadQr = () => {
      clearTimeout(retry);
      fetchQrToken().then(draw).then(
        (url) => { if (!stop) { setQr(url); cacheQr(url); } },
        () => { if (!stop) retry = window.setTimeout(loadQr, 8000); }   // keep the saved QR, try again soon
      );
    };
    const refreshPass = () => fetchMyPass().then((d) => { if (!stop) setMyPass(d); }, () => {});
    loadQr(); refreshPass();
    const passTimer = window.setInterval(refreshPass, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') refreshPass(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stop = true; clearTimeout(retry); clearInterval(passTimer); document.removeEventListener('visibilitychange', onVisible); };
  }, [profile?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    const name = normalizeName(form.name);
    if (!name || (!BACKEND_ENABLED && !form.email.trim()) || !form.phone.trim() || !form.college.trim()) {
      window.alert('Please fill in all the details.');
      return;
    }
    if (!isCapsName(name)) {
      window.alert('Name must be in CAPITAL LETTERS only (for example: JOSEPH VIJAY).');
      return;
    }
    // A mobile number: 10 digits, or 12 with the 91 country code (spaces, dashes and + are fine). Same rule as the server.
    if (form.phone.trim().length > 20 || !/^(91)?\d{10}$/.test(form.phone.replace(/\D/g, ''))) {
      window.alert('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (BACKEND_ENABLED) {
      // The server issues the ID and takes the email from the verified Google account.
      setBusy(true);
      createMyProfile({ name, phone: form.phone.trim(), college: form.college.trim() })
        .then(onProfile, (err) => window.alert(backendError(err)))
        .finally(() => setBusy(false));
      return;
    }
    onProfile(createProfile({ name, email: form.email.trim(), phone: form.phone.trim(), college: form.college.trim() }));
  };

  const field = 'w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-400';
  const label = 'text-xs font-mono font-bold tracking-widest text-slate-400 block mb-1.5';

  return (
    <section className="min-h-[calc(100vh-5rem)] px-4 sm:px-6 lg:px-8 pt-8 pb-28 sm:py-14 max-w-5xl mx-auto">

      <div className="mp-head relative text-center max-w-2xl mx-auto mt-8 mb-10 space-y-3">
        {/* Label: wide display type between energon hazard stripes (same as "Fest passes"), on a dark plate so the
            arena behind it (rings, lights) never runs through the letters */}
        <div className="mp-plate inline-flex items-center gap-3 sm:gap-4">
          <span className="pass-hatch" style={{ ['--c' as string]: '#facc15' }} aria-hidden="true" />
          <span className="lead-label text-xs sm:text-sm">My pass</span>
          <span className="pass-hatch lead-hatch-r" style={{ ['--c' as string]: '#facc15' }} aria-hidden="true" />
        </div>
        <h1 className="text-4xl sm:text-6xl font-black tracking-tight uppercase bg-clip-text text-transparent bg-gradient-to-r from-slate-200 via-amber-400 to-yellow-500">
          {profile ? 'Your Optimus ID' : 'Get Your Optimus ID'}
        </h1>
        <p className="text-slate-300 text-sm sm:text-base">
          {profile
            ? 'Show this QR at the gate when you arrive and again at each event you booked. Certificates are issued only for events where you were scanned.'
            : 'Every participant needs an Optimus ID to register, join a team and get certificates.'}
        </p>
      </div>

      {profile ? (
        <div className="max-w-xl mx-auto rounded-3xl tf-plate bg-slate-900/90 border border-slate-800 p-6 sm:p-8 space-y-6 text-center">
          <div>
            <p className="text-[11px] font-mono tracking-[0.3em] text-slate-400">OPTIMUS ID</p>
            <p className="mt-1 text-3xl sm:text-4xl font-black tracking-widest text-amber-300 font-mono">{profile.id}</p>
            <p className="mt-2 text-lg font-black tracking-wide text-white">{profile.name}</p>
            <p className="text-xs text-slate-400">{profile.college}</p>
          </div>
          <div className="relative mx-auto w-56 sm:w-64 aspect-square rounded-2xl bg-white p-3">
            {qr && <img src={qr} alt={`QR code for ${profile.id}`} className="w-full h-full" />}
          </div>
          {BACKEND_ENABLED && (
            <>
              <p className="text-[11px] font-mono text-slate-400 leading-relaxed">
                One QR for the whole fest: the gate on both days and every event you booked (listed below). It never
                changes and works without internet, so you can save a screenshot. Keep it to yourself: it is your entry.
              </p>
              <PassStatus data={myPass} />
            </>
          )}
          {/* Staff only: shown when this Google account is on the server's staff list. The buttons are a
              convenience; the scanner and admin pages (and the database) check the account again themselves. */}
          {BACKEND_ENABLED && staff && (
            <div className="rounded-2xl tf-plate tf-plate-sm border border-amber-500/30 bg-amber-500/5 p-4 space-y-3 text-left">
              <p className="text-[10px] font-mono font-bold tracking-widest text-amber-300">{staff.role === 'scanner' ? 'ATTENDANCE PORTAL ACCESS' : `STAFF TOOLS · ${staff.role.toUpperCase()}`}</p>
              <div className={`grid gap-3 ${staff.role === 'admin' ? 'sm:grid-cols-2' : ''}`}>
                <button onClick={() => openStaffPage('#scan')} className="tfb tfb-gold w-full px-4 py-3.5 text-xs tracking-[0.2em]">
                  <ScanLine className="w-4 h-4" /> {staff.role === 'scanner' ? 'OPEN ATTENDANCE PORTAL' : 'OPEN SCANNER'}
                </button>
                {staff.role === 'admin' && (
                  <button onClick={() => openStaffPage('#admin')} className="tfb tfb-blue w-full px-4 py-3.5 text-xs tracking-[0.2em]">
                    <Shield className="w-4 h-4" /> OPEN ADMIN PANEL
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            {qr && !BACKEND_ENABLED && (
              <a
                href={qr}
                download={`${profile.id}-QR.png`}
                className="tfb tfb-gold px-6 py-3.5 text-xs tracking-[0.2em]"
              >
                <Download className="w-4 h-4" /> DOWNLOAD QR
              </a>
            )}
            <button
              onClick={() => { if (BACKEND_ENABLED) signOutUser(); else { signOutProfile(); onProfile(null); } }}
              className="tfb tfb-blue px-6 py-3.5 text-xs tracking-[0.2em]"
            >
              SIGN OUT
            </button>
          </div>
        </div>
      ) : BACKEND_ENABLED ? (
        <div className="max-w-xl mx-auto rounded-3xl tf-plate bg-slate-950/90 border border-amber-400/30 p-6 sm:p-8 space-y-5">
          {!authReady ? (
            <p className="text-center text-sm font-mono text-slate-400">Checking your sign-in…</p>
          ) : !authUser ? (
            <>
              <button
                type="button"
                onClick={googleSignIn}
                disabled={busy}
                className="tfb tfb-gold w-full py-3.5 text-xs tracking-[0.18em] gap-3 disabled:opacity-60"
              >
                <GoogleMark /> {busy ? 'OPENING GOOGLE…' : 'SIGN IN WITH GOOGLE'}
              </button>
              <label className="flex items-center justify-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="w-4 h-4 accent-amber-400" />
                Remember me on this device
              </label>
              <p className="text-xs text-slate-400 text-center leading-relaxed">
                Your Optimus ID is tied to your Google account, so only you can use it. Your details are stored securely and are never shown to other participants.
              </p>
            </>
          ) : (
            <form onSubmit={create} noValidate className="space-y-5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-mono text-slate-400 truncate">Signed in as <span className="text-slate-200">{authUser.email}</span></span>
                <button type="button" onClick={() => signOutUser()} className="shrink-0 font-mono font-bold tracking-widest text-slate-400 hover:text-white">SWITCH</button>
              </div>
              <div>
                <label htmlFor="mp-name" className={label}>NAME (CAPITAL LETTERS ONLY)</label>
                <input id="mp-name" type="text" autoComplete="name" placeholder="e.g. JOSEPH VIJAY" value={form.name}
                  onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, name: v })); }} className={field} />
              </div>
              <div>
                <label htmlFor="mp-college" className={label}>COLLEGE / INSTITUTION</label>
                <input id="mp-college" type="text" autoComplete="organization" placeholder="Your college name" value={form.college}
                  onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, college: v })); }} className={field} />
              </div>
              <div>
                <label htmlFor="mp-phone" className={label}>PHONE</label>
                <input id="mp-phone" type="tel" autoComplete="tel" placeholder="+91 9876543210" value={form.phone}
                  onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, phone: v })); }} className={field} />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-4 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 text-black text-xs font-black tracking-widest flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <QrCode className="w-4 h-4" /> {busy ? 'CREATING…' : 'GET OPTIMUS ID'}
              </button>
            </form>
          )}
        </div>
      ) : (
        <form onSubmit={create} noValidate className="max-w-xl mx-auto rounded-3xl tf-plate bg-slate-900/90 border border-slate-800 p-6 sm:p-8 space-y-5">
          <button
            type="button"
            disabled
            className="tfb tfb-gold w-full py-3.5 text-xs tracking-[0.18em] gap-3 opacity-60 cursor-not-allowed"
            title="Google sign-in arrives with the backend"
          >
            <GoogleMark /> SIGN IN WITH GOOGLE · COMING SOON
          </button>
          <div className="flex items-center gap-3 text-[10px] font-mono tracking-widest text-slate-500">
            <span className="h-px flex-1 bg-slate-800" /> FOR NOW, ENTER YOUR DETAILS <span className="h-px flex-1 bg-slate-800" />
          </div>
          <div>
            <label htmlFor="mp-name" className={label}>NAME (CAPITAL LETTERS ONLY)</label>
            <input id="mp-name" type="text" autoComplete="name" placeholder="e.g. JOSEPH VIJAY" value={form.name}
              onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, name: v })); }} className={field} />
          </div>
          <div>
            <label htmlFor="mp-college" className={label}>COLLEGE / INSTITUTION</label>
            <input id="mp-college" type="text" autoComplete="organization" placeholder="Your college name" value={form.college}
              onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, college: v })); }} className={field} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="mp-email" className={label}>EMAIL</label>
              <input id="mp-email" type="email" autoComplete="email" placeholder="you@gmail.com" value={form.email}
                onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, email: v })); }} className={field} />
            </div>
            <div>
              <label htmlFor="mp-phone" className={label}>PHONE</label>
              <input id="mp-phone" type="tel" autoComplete="tel" placeholder="+91 9876543210" value={form.phone}
                onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, phone: v })); }} className={field} />
            </div>
          </div>
          <button
            type="submit"
            className="w-full py-4 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 hover:from-amber-300 hover:to-yellow-400 text-black text-xs font-black tracking-widest flex items-center justify-center gap-2"
          >
            <QrCode className="w-4 h-4" /> GET OPTIMUS ID
          </button>
        </form>
      )}
      {IDENTITY_DEMO && !BACKEND_ENABLED && <DemoNote>IDs are saved only in this browser until Google sign-in and the backend are connected.</DemoNote>}
    </section>
  );
}

/* ===================== "NATIONAL LEVEL TECHNO FEST" SCROLL SECTION ===================== */
// Second "page" after the hero: an opaque Cybertron backdrop (drifting energon shards on dark steel,
// a faint hex grid and a big Autobot insignia) where the headline assembles as you scroll.
// Scroll progress is written to one CSS variable (--p, 0 → 1); every transform reads it in CSS,
// so React never re-renders while scrolling.

// Drifting energon shards: short diagonal streaks with a slight colour split (like a fast camera pass).
function EnergonShards({ className, density = 1 }: { className?: string; density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lowTier = document.documentElement.classList.contains('tier-low');
    const COUNT = Math.max(6, Math.round((lowTier ? 26 : 60) * density));
    const COLORS = ['250,204,21', '251,191,36', '34,211,238', '148,197,255'];
    let w = 0, h = 0, raf = 0, visible = false, last = performance.now();
    // The streaks fade in (instead of popping on at full brightness) whenever they start up again: when the
    // section first shows, when it scrolls back into view, and when the EXPLORE glide that held them ends.
    const FADE_IN = 0.9;                          // seconds
    let fade = reduce ? 1 : 0, held = false;
    // Also wipes the last frame, so streaks left over from an earlier visit don't flash up during the glide back in.
    const restartFade = () => { if (reduce) return; fade = 0; if (w && h) g.clearRect(0, 0, w, h); };
    type Shard = { x: number; y: number; len: number; speed: number; alpha: number; c: string; thick: number };
    const shards: Shard[] = [];
    const spawn = (s: Partial<Shard> = {}): Shard => ({
      x: Math.random() * w, y: Math.random() * h,
      len: 14 + Math.random() * 46, speed: 40 + Math.random() * 120,
      alpha: 0.25 + Math.random() * 0.6, c: COLORS[(Math.random() * COLORS.length) | 0],
      thick: Math.random() < 0.2 ? 2.2 : 1.2, ...s
    });
    const resize = () => {
      // Hidden (0 × 0: built behind the hero page, or the page switched back to the hero): keep the last
      // real size and leave the shards alone. Otherwise they would all (re)spawn in the same corner and fly
      // along one diagonal — a single long streak across the headline.
      const nw = cv.clientWidth, nh = cv.clientHeight;
      if (!nw || !nh) return;
      if (!w || !h) restartFade();                // first real size: the section has just appeared
      // thin streaks: no need for more than ~1.6 million pixels, however big or dense the screen is
      const dpr = Math.min(window.devicePixelRatio || 1, lowTier ? 1 : 1.5, Math.sqrt(1.6e6 / (nw * nh)));
      w = nw; h = nh;
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!shards.length) for (let i = 0; i < COUNT; i++) shards.push(spawn());
    };
    // Shards fly down-right at a shallow angle.
    const DX = Math.cos(0.38), DY = Math.sin(0.38);
    const draw = (dt: number) => {
      if (!w || !h) return;
      g.clearRect(0, 0, w, h);
      fade = Math.min(1, fade + dt / FADE_IN);
      const k = fade * fade * (3 - 2 * fade);     // ease in and out
      if (k <= 0) return;
      g.globalAlpha = k;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      for (const s of shards) {
        s.x += DX * s.speed * dt;
        s.y += DY * s.speed * dt;
        if (s.x - s.len > w || s.y - s.len > h) Object.assign(s, spawn({ x: -Math.random() * w * 0.3, y: Math.random() * h - h * 0.3 }));
        const x2 = s.x - DX * s.len, y2 = s.y - DY * s.len;
        // faint red/blue ghosts either side, then the bright core
        g.lineWidth = s.thick;
        g.strokeStyle = `rgba(239,68,68,${s.alpha * 0.35})`;
        g.beginPath(); g.moveTo(s.x - 1.5, s.y); g.lineTo(x2 - 1.5, y2); g.stroke();
        g.strokeStyle = `rgba(56,189,248,${s.alpha * 0.35})`;
        g.beginPath(); g.moveTo(s.x + 1.5, s.y); g.lineTo(x2 + 1.5, y2); g.stroke();
        g.strokeStyle = `rgba(${s.c},${s.alpha})`;
        g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(x2, y2); g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
    };
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min((t - last) / 1000, 0.05);
      last = t;
      // the streaks hold still while EXPLORE / the way back glides: that second's frame time goes to the page
      if (tfDrive.on || sceneGate.glide) { held = true; return; }
      if (held) { held = false; restartFade(); }  // the glide just ended: bring the streaks in gently
      draw(dt);
    };
    resize();
    draw(0);
    // Only animate while on screen.
    const io = new IntersectionObserver(([e]) => {
      const wasVisible = visible;
      visible = e.isIntersecting;
      cancelAnimationFrame(raf);
      if (visible && !wasVisible) restartFade();
      if (visible && !reduce) { last = performance.now(); raf = requestAnimationFrame(loop); }
    });
    io.observe(cv);
    const ro = new ResizeObserver(() => { resize(); draw(0); });
    ro.observe(cv);
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); };
  }, []);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

/* One continuous scene behind everything from the passes down to the FAQ: Cybertron at night. A navy sky with an
   energon glow on the horizon, a faint hex grid, a distant city skyline and a few drifting energon streaks. It is
   sticky (it stays put while the sections scroll over it), so the whole lower half of the site reads as one place
   instead of a stack of black boxes; the sections themselves are see-through and keep only their own soft accents. */
const SKYLINE = (() => {
  // Deterministic, so the skyline is the same on every visit and on every device.
  let seed = 27;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const layer = (minH: number, maxH: number, minW: number, maxW: number, windows: number) => {
    let x = -20, d = 'M-20 300';
    const lights: { x: number; y: number; c: number }[] = [];
    while (x < 1620) {
      const w = minW + rnd() * (maxW - minW);
      const h = minH + rnd() * (maxH - minH);
      const top = 300 - h;
      const kind = rnd();
      // flat roof, a chamfered (Cybertron-cut) roof, or a spire
      if (kind < 0.45) d += ` L${x.toFixed(1)} ${top.toFixed(1)} L${(x + w).toFixed(1)} ${top.toFixed(1)}`;
      else if (kind < 0.8) {
        const c = Math.min(w * 0.35, 14);
        d += ` L${x.toFixed(1)} ${(top + c).toFixed(1)} L${(x + c).toFixed(1)} ${top.toFixed(1)} L${(x + w - c).toFixed(1)} ${top.toFixed(1)} L${(x + w).toFixed(1)} ${(top + c).toFixed(1)}`;
      } else {
        const mid = x + w / 2, sp = 18 + rnd() * 34;
        d += ` L${x.toFixed(1)} ${top.toFixed(1)} L${(mid - 2).toFixed(1)} ${top.toFixed(1)} L${mid.toFixed(1)} ${(top - sp).toFixed(1)} L${(mid + 2).toFixed(1)} ${top.toFixed(1)} L${(x + w).toFixed(1)} ${top.toFixed(1)}`;
      }
      d += ` L${(x + w).toFixed(1)} 300`;
      for (let i = 0; i < windows; i++) {
        if (rnd() < 0.55) lights.push({ x: x + 3 + rnd() * Math.max(1, w - 6), y: top + 8 + rnd() * Math.max(1, h - 16), c: rnd() < 0.7 ? 0 : 1 });
      }
      x += w + rnd() * 6;
    }
    return { d: d + ' L1620 300 Z', lights };
  };
  return { far: layer(60, 190, 26, 70, 2), near: layer(30, 120, 40, 110, 3) };
})();

function CybertronWorld() {
  const lowTier = typeof document !== 'undefined' && document.documentElement.classList.contains('tier-low');
  return (
    <div className="cyb-world-bg" aria-hidden="true">
      <div className="cyb-sky absolute inset-0" />
      <div className="cyb-hex absolute inset-0" />
      {!lowTier && <EnergonShards className="cyb-shards absolute inset-0 w-full h-full" density={0.45} />}
      <svg className="cyb-skyline absolute inset-x-0 bottom-0 w-full" viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="cybFar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#14223f" /><stop offset="1" stopColor="#0b1428" />
          </linearGradient>
          <linearGradient id="cybNear" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0b1324" /><stop offset="1" stopColor="#05080f" />
          </linearGradient>
        </defs>
        <path d={SKYLINE.far.d} fill="url(#cybFar)" opacity=".85" />
        {SKYLINE.far.lights.map((l, i) => (
          <rect key={`f${i}`} x={l.x} y={l.y} width="2.2" height="3" fill={l.c ? '#67e8f9' : '#fbbf24'} opacity=".35" />
        ))}
        <path d={SKYLINE.near.d} fill="url(#cybNear)" />
        {SKYLINE.near.lights.map((l, i) => (
          <rect key={`n${i}`} x={l.x} y={l.y} width="2.6" height="3.4" fill={l.c ? '#67e8f9' : '#fde68a'} opacity=".55" />
        ))}
      </svg>
      <div className="cyb-haze absolute inset-x-0 bottom-0" />
      <div className="cyb-vignette absolute inset-0" />
    </div>
  );
}

function TechnoFestSection({ full = false }: { full?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.style.setProperty('--p', '1'); return; }
    let raf = 0;
    const update = () => {
      raf = 0;
      if (tfDrive.on) return;   // the EXPLORE transition is animating this section
      if (page2.hidden || !el.offsetParent) { sceneGate.scroll = false; return; }   // hidden behind the hero page
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // The section is its own page now (reached through EXPLORE), so it is always fully assembled.
      el.style.setProperty('--p', '1');
      // The 3D arena stays dimmed under this section and the prize vault, and lifts again before the
      // events section, where the robots need it.
      const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
      const roster = document.getElementById('roster');
      const leave = roster ? clamp01((vh - roster.getBoundingClientRect().top) / (vh * 0.6)) : 0;
        // Every section from here down has its own opaque backdrop (techno fest, prizes, the roster's armour
      // wall, passes, FAQ, footer), so once this section reaches the top nothing of the 3D scene is visible.
      sceneGate.scroll = r.top <= 1;
      pageVar('--hero-out', '1');
      pageVar('--scene-dim', (1 - leave).toFixed(3));   // same level the EXPLORE transition ends on
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      pageVar('--hero-out', '0');
      pageVar('--scene-dim', '0');
      sceneGate.scroll = false;
    };
  }, []);

  // Each word slides in from its own side; i staggers them so the headline assembles in order.
  // Clicking the headline flashes an energon pulse across the words and moves to the next scheme.
  const SCHEMES = [
    ['text-white', 'tf-metal', 'tf-gold'],      // Autobot: white, silver, gold
    ['text-white', 'tf-metal', 'tf-energon'],   // Energon: white, silver, cyan
    ['text-white', 'tf-metal', 'tf-decepticon'] // Decepticon: white, silver, red (Megatron's colour)
  ];
  const [scheme, setScheme] = useState(0);
  const [zap, setZap] = useState(0);   // bumps on every click to restart the flash animation
  const lines: { words: string[]; cls: string }[] = [
    { words: ['THE', 'BIGGEST'], cls: SCHEMES[scheme][0] },
    { words: ['NATIONAL', 'LEVEL'], cls: SCHEMES[scheme][1] },
    { words: ['TECHNO', 'FEST'], cls: SCHEMES[scheme][2] }
  ];
  const facts = [
    { label: 'DATES', value: 'FEB 5 – 6', sub: '2027' },
    { label: 'ARENAS', value: '04', sub: 'LEADERS' },
    { label: 'EVENTS', value: '10+', sub: 'TECH & FUN' },
    { label: 'HACKATHON', value: '24', sub: 'HOURS' }
  ];
  let wi = 0;
  return (
    <section ref={ref} className={`tf-sec relative z-10 overflow-hidden ${full ? 'tf-full' : ''}`} style={{ ['--p' as string]: tfDrive.on ? 0 : 1 }}>
      {/* Backdrop: dark Cybertron steel, energon shards, hex grid, insignia watermark */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,#0f1b33_0%,#060a14_55%,#03050b_100%)]" />
      <div className="tf-hex tf-hex-fade absolute inset-0 opacity-[0.07]" />
      <img
        src={BASE + 'assets/logo-hd.webp'} alt="" aria-hidden="true" decoding="async"
        className="tf-emblem absolute left-1/2 top-1/2 w-[min(70vw,640px)] -translate-x-1/2 -translate-y-1/2 opacity-[0.06] pointer-events-none select-none"
      />
      <EnergonShards className="absolute inset-0 w-full h-full" />
      {/* Horizon glow where the arena floor meets the section: a warm haze instead of an edge line */}
      <div className="absolute inset-x-0 top-0 h-[30vh] bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(250,204,21,.10),transparent_70%)]" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-[#03050b]" aria-hidden="true" />
      {/* Energon conduit, part 1: from under the fact panels down into the prize section */}
      <div className="pv-conduit absolute left-1/2 bottom-0 h-20 sm:h-24" aria-hidden="true"><i /><i /></div>

      {/* Fills the screen under the header: this is the page EXPLORE lands on */}
      <div className="relative min-h-[calc(100svh-5rem)] flex flex-col items-center justify-center sm:justify-start px-4 pb-20 pt-3 sm:pt-4 text-center">
        {/* Energon horizon: an Autobot-visor chevron drawn outward from a bright core as the section
            assembles; it stays as a divider above the KPR line, no wider than the hero's ring */}
        <div className="tf-horizon relative w-[min(54vh,86vw)] h-8 sm:h-10 mb-5 sm:mb-6 pointer-events-none" aria-hidden="true">
          <svg viewBox="0 0 1000 40" preserveAspectRatio="none" className="w-full h-full overflow-visible">
            <defs>
              <linearGradient id="tfHz" x1="0" y1="0" x2="1000" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#22d3ee" stopOpacity="0" />
                <stop offset=".3" stopColor="#22d3ee" />
                <stop offset=".5" stopColor="#facc15" />
                <stop offset=".7" stopColor="#22d3ee" />
                <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path pathLength={1} className="tf-hz-line" d="M500 30 H545 L570 8 H1000" />
            <path pathLength={1} className="tf-hz-line" d="M500 30 H455 L430 8 H0" />
          </svg>
          <span className="tf-hz-core" />
        </div>
        <p className="tf-kicker font-sans text-sm sm:text-lg font-semibold tracking-[0.06em] text-slate-200">
          KPR Institute of Engineering and Technology
          <span className="mx-2.5 text-amber-400">·</span>
          <span className="text-amber-300">Coimbatore</span>
        </p>
        <h2
          key={zap}
          onClick={() => { setScheme((n) => (n + 1) % SCHEMES.length); setZap((n) => n + 1); }}
          className={`mt-6 font-black uppercase leading-[0.88] tracking-tight cursor-pointer select-none ${zap ? 'tf-zap' : ''}`}
          style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', fontSize: 'clamp(3rem, 10.5vw, 9.5rem)' }}
        >
          {lines.map((line, li) => (
            <span key={li} className="block">
              {line.words.map((word, k) => {
                const i = wi++;
                const from = k === 0 ? -1 : 1;
                return (
                  <span
                    key={word}
                    className={`tf-word inline-block ${line.cls}`}
                    style={{ ['--i' as string]: i, ['--from' as string]: from, marginRight: k === 0 ? '0.18em' : 0 }}
                  >
                    {word}
                  </span>
                );
              })}
            </span>
          ))}
        </h2>
        <p className="tf-kicker mt-6 sm:mt-7 font-sans text-sm sm:text-lg font-semibold italic tracking-[0.18em] text-slate-200 uppercase">
          Touch and feel the{' '}<span className="ml-1.5 text-amber-300 not-italic font-extrabold">techno fest</span>
        </p>
        <div className="mt-10 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 w-full max-w-4xl">
          {facts.map((f, k) => (
            <div key={f.label} className="tf-stat" style={{ ['--k' as string]: k }}>
              <div className="tf-stat-in px-4 py-4 sm:py-5 text-left">
                <div className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rotate-45 bg-cyan-400" />
                  <span className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.16em] text-cyan-200" style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '112%', textShadow: '0 0 12px rgba(34,211,238,.45)' }}>{f.label}</span>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-black leading-none text-white text-2xl sm:text-4xl whitespace-nowrap" style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', wordSpacing: '0.15em' }}>
                    {f.value}
                  </span>
                  <span className="font-plex text-[10px] sm:text-[11px] font-bold tracking-widest text-amber-300">{f.sub}</span>
                </div>
                <div className="mt-3 flex gap-1" aria-hidden="true">
                  {[0, 1, 2, 3].map((b) => (
                    <span key={b} className={`h-1 flex-1 ${b <= k ? 'bg-amber-400/80' : 'bg-slate-700/70'}`} />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ===================== PRIZE POOL SECTION ===================== */
// Deterministic golden motes so React re-renders don't reshuffle them.
const PRIZE_MOTES = Array.from({ length: 16 }, (_, i) => {
  const r = (n: number) => { const x = Math.sin(i * 41.17 + n * 13.3) * 9731.7; return x - Math.floor(x); };
  return { left: r(1) * 100, top: 12 + r(2) * 74, size: 2 + r(3) * 3.5, dur: 7 + r(4) * 7, delay: -r(5) * 12 };
});

/* ========================= CHIEF GUESTS ========================= */
// The guests of the fest, from the admin panel. The first one is the headline: a spotlight with the name set
// huge beside a framed portrait; the rest follow as tall cards. A guest not yet announced shows an encrypted
// silhouette. Portraits are greyscale until pointed at, like a hologram coming online.
function GuestSilhouette() {
  return (
    <svg viewBox="0 0 200 240" className="absolute inset-0 w-full h-full" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="gsFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#334155" /><stop offset="1" stopColor="#0f172a" />
        </linearGradient>
      </defs>
      <path d="M100 38c24 0 40 19 40 45 0 18-7 33-18 42 4 9 12 13 26 18 22 8 40 22 44 57H8c4-35 22-49 44-57 14-5 22-9 26-18-11-9-18-24-18-42 0-26 16-45 40-45z" fill="url(#gsFill)" />
    </svg>
  );
}
function GuestPortrait({ g, big = false }: { g: Guest; big?: boolean }) {
  return (
    <div className={`guest-frame ${big ? 'guest-frame-big' : ''}`}>
      <img src={BASE + 'assets/logo-hd.webp'} alt="" aria-hidden="true" className="guest-ins" />
      {g.revealed && g.photo
        ? <img src={g.photo} alt={g.name} loading="lazy" decoding="async" className="guest-photo" />
        : <GuestSilhouette />}
      {!g.revealed && (
        <div className="guest-lock">
          <span className="guest-lock-k">IDENTITY ENCRYPTED</span>
          <span className="guest-lock-b" aria-hidden="true">▚▞▚▞▚▞▚</span>
        </div>
      )}
      <span className="guest-scan" aria-hidden="true" />
    </div>
  );
}
function GuestsSection({ guests }: { guests: Guest[] }) {
  // Every guest in one row of equal cards, the chief guest first (gold). Any number works: the cards shrink to
  // fit (about six across on a laptop); past that the row slides sideways, with arrows on wide screens and a
  // swipe on phones.
  const row = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const check = () => setEdge({ l: el.scrollLeft > 4, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    el.scrollLeft = 0;
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', check); ro.disconnect(); };
  }, [guests.length]);
  if (!guests.length) return null;
  const name = (g: Guest) => (g.revealed && g.name ? g.name : 'To be announced');
  const slide = (dir: number) => { const el = row.current; if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' }); };
  return (
    <section id="guests" aria-labelledby="guests-title" className="guests-sec relative scroll-mt-20 overflow-hidden">
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <div className="tf-hex absolute inset-0 opacity-[0.05]" />
        <div className="guests-glow absolute inset-0" />
      </div>
      <div className="pv-conduit absolute left-1/2 top-0 h-16 sm:h-20" aria-hidden="true"><i /><i /></div>
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 pb-20 sm:pb-24">
        <div className="text-center mb-12 sm:mb-14 space-y-3">
          <SectionLabel n="05">Guests</SectionLabel>
          <h2 id="guests-title" className="sec-title">Chief guests</h2>
        </div>

        <div className={`guest-rail ${edge.l ? 'g-more-l' : ''} ${edge.r ? 'g-more-r' : ''}`}>
          <div ref={row} className="guest-row" role="list">
            {guests.map((g, i) => (
              <article key={g.id} role="listitem" className={`guest-card ${i === 0 ? 'guest-card-lead' : ''}`}>
                <GuestPortrait g={g} big={i === 0} />
                <div className="guest-card-text">
                  <HudLabel>{g.tag}</HudLabel>
                  <h3 className={`hud-title guest-card-name mt-2 ${g.revealed && g.name ? (i === 0 ? 'guest-card-name-lead' : '') : 'text-slate-400'}`}>{name(g)}</h3>
                  <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-snug">{g.revealed && g.role ? g.role : 'Revealed soon'}</p>
                </div>
              </article>
            ))}
          </div>
          {edge.l && <button type="button" onClick={() => slide(-1)} aria-label="Previous guests" className="guest-arrow guest-arrow-l"><ChevronLeft className="w-5 h-5" /></button>}
          {edge.r && <button type="button" onClick={() => slide(1)} aria-label="More guests" className="guest-arrow guest-arrow-r"><ChevronRight className="w-5 h-5" /></button>}
        </div>
      </div>
    </section>
  );
}

/* =========================== SPONSORS ============================= */
// The alliance: sponsors grouped by tier (the tier set huge on the left, the logos on armour plates on the
// right), then every logo again in a convoy that rolls across the bottom. Empty until the admin adds sponsors:
// then the open slots are shown instead.
function SponsorPlate({ s }: { s: Sponsor }) {
  const body = (
    <>
      <span className={`sp-plate ${s.dark ? 'sp-plate-dark' : ''}`}>
        {s.logo ? <img src={s.logo} alt={s.name} loading="lazy" decoding="async" /> : <span className="sp-plate-name">{s.name}</span>}
      </span>
      <span className="sp-cap">{s.name}</span>
    </>
  );
  return s.url
    ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="sp-item" aria-label={`${s.name} (opens their site)`}>{body}</a>
    : <div className="sp-item">{body}</div>;
}
function SponsorsSection({ sponsors }: { sponsors: Sponsor[] }) {
  const order = (t: string) => { const i = SPONSOR_TIERS.findIndex((x) => x.toLowerCase() === t.toLowerCase()); return i < 0 ? 99 : i; };
  // The fest's presenters are always listed first; the sponsors an admin adds in the panel follow.
  const presenters: Sponsor[] = [
    { id: 'p-acmw', name: 'ACM-W', tier: 'Presented By', logo: BASE + 'assets/acmw.png', url: '' },
    { id: 'p-nexora', name: 'NEXORA', tier: 'Co-Presented By', logo: BASE + 'assets/nexora.png', url: '', dark: true }   // its logo is made for dark navy
  ];
  const all = [...presenters, ...sponsors.filter((x) => !presenters.some((p) => p.name.toLowerCase() === x.name.trim().toLowerCase()))];
  const tiers: { tier: string; items: Sponsor[] }[] = [];
  all.forEach((s) => {
    const g = tiers.find((x) => x.tier.toLowerCase() === s.tier.toLowerCase());
    if (g) g.items.push(s); else tiers.push({ tier: s.tier, items: [s] });
  });
  tiers.sort((a, b) => order(a.tier) - order(b.tier));
  const convoy = all.filter((s) => s.logo);
  return (
    <section id="sponsors" aria-labelledby="sponsors-title" className="sponsors-sec relative scroll-mt-20 overflow-hidden">
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        {/* the same honeycomb as the chief guests above it */}
        <div className="tf-hex absolute inset-0 opacity-[0.05]" />
        <div className="sponsors-glow absolute inset-0" />
      </div>
      <div className="pv-conduit absolute left-1/2 top-0 h-16 sm:h-20" aria-hidden="true"><i /><i /></div>
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 pb-16">
        <div className="text-center mb-12 sm:mb-14 space-y-3">
          <SectionLabel n="06">Partners</SectionLabel>
          <h2 id="sponsors-title" className="sec-title">Sponsors &amp; partners</h2>
        </div>

        {/* one compact card per tier: its name and number on top, its logos inside; centred and wrapping */}
        <div className="sp-cards">
          {tiers.map((t, i) => (
            <div key={t.tier} className={`sp-card ${t.items.length > 1 ? 'sp-card-multi' : ''}`}>
              <span className="sp-card-num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="sp-card-tier">{t.tier}</h3>
              <div className="sp-card-logos">
                {t.items.map((s) => <SponsorPlate key={s.id} s={s} />)}
              </div>
            </div>
          ))}
        </div>
        {/* until an admin adds sponsors, small open slots invite them */}
        {!sponsors.length && (
          <div className="sp-cards mt-5">
            {['Title Sponsor', 'Associate Sponsor', 'Technical Partner'].map((t) => (
              <div key={t} className="sp-card sp-card-open">
                <h3 className="sp-card-tier">{t}</h3>
                <span className="sp-slot block mt-2 text-center font-black uppercase tracking-wide text-slate-300" style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '70%', fontSize: '1.25rem' }}>Slot open</span>
                <span className="mt-1.5 block text-center text-[11px] text-slate-400">Partner with OPTIMUS '27</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* The convoy: every logo rolling past, twice over so the loop never shows a gap */}
      {convoy.length >= 3 && (
        <div className="sp-convoy" aria-hidden="true">
          <div className="sp-convoy-track" style={{ ['--n' as string]: convoy.length } as React.CSSProperties}>
            {[...convoy, ...convoy].map((s, i) => (
              <span key={i} className="sp-convoy-item"><img src={s.logo} alt="" loading="lazy" decoding="async" /></span>
            ))}
          </div>
        </div>
      )}
      <div className="h-16 sm:h-20" />
    </section>
  );
}

// FAQ, below the passes: chamfered Cybertronian panels, one open at a time. Answers use the site's own
// facts (dates, passes and prices come from the data above, so they stay in step).
// The site's own scrollbar. The browser's scrollbar takes ~15px of width on pages that scroll and none on pages
// that don't (the hero page), so every switch between them made the whole layout jump sideways and re-flow. This
// one floats over the page instead (the native bar is hidden while it is mounted), so the width never changes:
// a slim gold thumb that can be dragged, with the track clickable, shown only when the page actually scrolls.
// hold: stay hidden (the hero page and the switches to / from the techno-fest page, which scroll the page
// programmatically: the bar would appear mid-way and then jump to the top as the hero is dropped).
function SiteScrollbar({ hold }: { hold: boolean }) {
  // Now a progress line along the top edge of the header: the native scrollbar stays hidden (no layout shift)
  // and this gold line fills from left to right with how far down the page you are.
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const refreshRef = useRef<() => void>(() => {});
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('custom-scroll');
    const track = trackRef.current!, thumb = thumbRef.current!;
    let raf = 0;
    const update = () => {
      raf = 0;
      const maxScroll = root.scrollHeight - window.innerHeight;
      const scrollable = !holdRef.current && maxScroll > 2 && document.body.style.overflow !== 'hidden';
      track.classList.toggle('is-on', scrollable);
      if (!scrollable) return;
      const p = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      thumb.style.transform = `scaleX(${p.toFixed(4)})`;
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    refreshRef.current = queue;
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    // The page's height changes without any single element to watch (pages switch, sections are revealed, content
    // overflows a one-screen root), so it is simply re-checked twice a second, plus on every scroll / resize,
    // page change and popup (which locks the page: the line hides).
    const tick = window.setInterval(queue, 500);
    window.addEventListener('hashchange', queue);
    window.addEventListener('popstate', queue);
    const mo = new MutationObserver(queue);
    mo.observe(document.body, { attributes: true, attributeFilter: ['style'] });
    update();
    return () => {
      cancelAnimationFrame(raf);
      root.classList.remove('custom-scroll');
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      window.removeEventListener('hashchange', queue);
      window.removeEventListener('popstate', queue);
      clearInterval(tick);
      mo.disconnect();
    };
  }, []);
  // the hold lifting (the techno-fest page has landed) or starting: show / hide right away
  useEffect(() => { refreshRef.current(); }, [hold]);
  return (
    <div ref={trackRef} className="site-sb" aria-hidden="true">
      <div ref={thumbRef} className="site-sb-thumb" />
    </div>
  );
}

/* ============================ FOOD & STAY ============================ */
// One page for staying over and eating: first the accommodation survey for the night of Feb 5 (Optimus ID + name,
// checked by the server like certificates; the answer can be changed), then the hackathon food token. One backdrop across
// the page: a base-camp blueprint grid with energon cubes over it. On laptops everything fits on one screen.
const STAY_ROOMS = [{ id: 'men', label: "Men's room" }, { id: 'women', label: "Women's room" }] as const;
const HACK_MEALS = [
  { meal: 'Lunch', when: 'Feb 5', time: '1:00 PM' },
  { meal: 'Dinner', when: 'Feb 5', time: '8:00 PM' },
  { meal: 'Breakfast', when: 'Feb 6', time: '7:00 AM' }
];

function FoodStayBackdrop() {
  useEffect(() => {
    sceneGate.page = true;
    return () => { sceneGate.page = false; };
  }, []);
  return (
    <div className="fs-bg fixed inset-0 -z-10 pointer-events-none overflow-hidden" aria-hidden="true">
      <div className="fs-blueprint absolute inset-0" />
      <div className="fs-cubes absolute inset-0" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_85%_75%_at_50%_45%,transparent_45%,rgba(3,5,11,.8)_100%)]" />
    </div>
  );
}

function FoodStayPage({ profile }: { profile: Profile | null }) {
  const [oid, setOid] = useState(profile?.id ?? '');
  const [name, setName] = useState(profile?.name ?? '');
  const [need, setNeed] = useState<boolean | null>(null);
  const [room, setRoom] = useState<'men' | 'women' | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'send'>('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [saved, setSaved] = useState<StayStatus | null>(null);
  const [editing, setEditing] = useState(true);
  // food survey (counting only): uses the same Optimus ID and name as the accommodation survey
  const [foodNeed, setFoodNeed] = useState<boolean | null>(null);
  const [foodSaved, setFoodSaved] = useState<FoodStatus | null>(null);
  const [foodEditing, setFoodEditing] = useState(true);
  const [foodBusy, setFoodBusy] = useState(false);
  const [foodErr, setFoodErr] = useState('');
  const showFood = (r: FoodStatus) => {
    setFoodSaved(r);
    if (r.answer) { setFoodNeed(r.answer.need); setFoodEditing(false); }
  };
  const sendFood = async () => {
    const bad = (checkWho() ? 'Enter your Optimus ID and name in the accommodation survey first.' : '')
      || (foodNeed === null ? 'Say whether you need food.' : '');
    setFoodErr(bad);
    if (bad) return;
    setFoodBusy(true);
    try { showFood(await submitFoodSurvey(who().id, who().nm, !!foodNeed)); }
    catch (e) { setFoodErr(backendError(e)); } finally { setFoodBusy(false); }
  };

  const who = () => ({ id: oid.trim().toUpperCase(), nm: name.trim().replace(/\s+/g, ' ').toUpperCase() });
  const checkWho = () => {
    const { id, nm } = who();
    if (!/^OPT27-\d{4,5}$/.test(id)) return 'Enter your Optimus ID (for example OPT27-4821).';
    if (!nm) return 'Enter your full name in capital letters, exactly as registered.';
    return '';
  };
  const show = (r: StayStatus) => {
    setSaved(r);
    if (r.answer) { setNeed(r.answer.need); setRoom(r.answer.room); setEditing(false); }
  };
  const lookUp = async () => {
    const bad = checkWho();
    setErr(bad); setInfo('');
    if (bad) return;
    setBusy('check');
    try {
      const [r, f] = await Promise.all([stayAnswer(who().id, who().nm), foodAnswer(who().id, who().nm)]);
      if (f.answer) showFood(f);
      if (r.answer) show(r); else setInfo('No accommodation answer saved for this Optimus ID yet. Answer the question below.');
    } catch (e) { setErr(backendError(e)); } finally { setBusy(''); }
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfo('');
    const bad = checkWho()
      || (need === null ? 'Say whether you need accommodation.' : '')
      || (need && !room ? "Pick a men's or women's room." : '');
    setErr(bad);
    if (bad) return;
    setBusy('send');
    try { show(await submitStaySurvey(who().id, who().nm, !!need, need ? ['feb5'] : [], need ? room : null)); }
    catch (e2) { setErr(backendError(e2)); } finally { setBusy(''); }
  };

  return (
    <section className="fs-page relative min-h-[calc(100vh-5rem)] lg:min-h-[calc(100dvh-5rem)] lg:justify-center px-4 sm:px-6 lg:px-8 pt-10 pb-28 sm:pt-12 lg:pt-3 lg:pb-3 flex flex-col">
      <FoodStayBackdrop />
      <div className="relative w-full max-w-6xl mx-auto flex flex-col">
        <div className="text-center max-w-3xl mx-auto mb-8 lg:mb-4 space-y-2 lg:space-y-1.5">
          <SectionLabel>Food &amp; stay</SectionLabel>
          <h1 className="sec-title">Refuel &amp; recharge</h1>
          <p className="fs-sub text-slate-300 text-sm">Base camp for the night and energon for the hackathon: tell us if you need a room, then see how food works.</p>
        </div>

        <div className="grid lg:grid-cols-2 gap-5 lg:gap-6 items-stretch">
          {/* 01 · Accommodation survey (left) */}
          <div className="fs-card fs-stay">
            <div className="fs-card-in">
              <div className="flex items-center gap-3">
                <span className="fs-step">01</span>
                <span className="fs-kicker"><BedDouble className="w-4 h-4" aria-hidden="true" /> Base camp</span>
                <span className="flex-1 h-px bg-gradient-to-r from-cyan-400/50 to-transparent" />
              </div>
              <h2 className="fs-h">Accommodation survey</h2>
              <p className="mt-2 lg:mt-1 text-[13px] text-slate-300 leading-relaxed lg:leading-snug">Coming from outside Coimbatore? Rooms are for one night only, Feb 5, between the fest days. The organisers contact everyone who needs one with the details.</p>

              {!editing && saved?.answer ? (
                <div className="mt-5 fs-done" role="status">
                  <p className="text-[10px] font-mono font-bold tracking-[0.3em] text-emerald-400">ANSWER SAVED</p>
                  <p className="mt-1 text-lg font-black tracking-wide text-white">{saved.name}</p>
                  <p className="text-xs font-mono text-amber-300">{saved.optimus_id}</p>
                  <p className="mt-3 text-sm text-slate-200">
                    {saved.answer.need
                      ? <>Needs a room for the night of <b className="text-white">Feb 5</b> · <b className="text-white">{saved.answer.room === 'women' ? "Women's" : "Men's"} room</b></>
                      : <>Does not need accommodation.</>}
                  </p>
                  <button type="button" onClick={() => setEditing(true)} className="tfb tfb-blue mt-4 px-5 py-3 text-xs tracking-[0.2em]">CHANGE ANSWER</button>
                </div>
              ) : (
                <form onSubmit={send} noValidate className="mt-4 lg:mt-3 space-y-4 lg:space-y-3 flex-1 flex flex-col">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="fs-id" className="fs-lbl">OPTIMUS ID</label>
                      <input id="fs-id" value={oid} onChange={(e) => setOid(e.target.value.toUpperCase())} placeholder="OPT27-4821" autoComplete="off" maxLength={11} className="fs-input font-mono" />
                    </div>
                    <div>
                      <label htmlFor="fs-name" className="fs-lbl">FULL NAME (CAPITALS)</label>
                      <input id="fs-name" value={name} onChange={(e) => setName(e.target.value.toUpperCase())} placeholder="AS REGISTERED" autoComplete="name" maxLength={60} className="fs-input" />
                    </div>
                  </div>
                  <fieldset>
                    <legend className="fs-lbl">DO YOU NEED ACCOMMODATION ON THE NIGHT OF FEB 5?</legend>
                    <div className="grid grid-cols-2 gap-3">
                      {([true, false] as const).map((v) => (
                        <button key={String(v)} type="button" aria-pressed={need === v} onClick={() => setNeed(v)} className={`fs-choice fs-choice-lg ${need === v ? 'is-on' : ''}`}>
                          {v ? 'YES, I NEED A ROOM' : 'NO, NOT NEEDED'}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {need && (
                    <>
                      <fieldset>
                        <legend className="fs-lbl">ROOM</legend>
                        <div className="grid grid-cols-2 gap-3">
                          {STAY_ROOMS.map((r) => (
                            <button key={r.id} type="button" aria-pressed={room === r.id} onClick={() => setRoom(r.id)} className={`fs-choice ${room === r.id ? 'is-on' : ''}`}>{r.label.toUpperCase()}</button>
                          ))}
                        </div>
                      </fieldset>
                    </>
                  )}
                  {err && <p role="alert" className="text-sm text-rose-300">{err}</p>}
                  {info && <p role="status" className="text-sm text-cyan-200">{info}</p>}
                  <div className="!mt-auto flex flex-wrap items-center gap-x-5 gap-y-3 pt-4">
                    <button type="submit" disabled={!!busy} className="tfb tfb-blue px-6 py-3.5 text-xs tracking-[0.2em] disabled:opacity-60">
                      {busy === 'send' ? 'SAVING…' : saved?.answer ? 'SAVE CHANGES' : 'SEND ANSWER'}
                    </button>
                    <button type="button" onClick={lookUp} disabled={!!busy} className="text-xs font-mono font-bold tracking-widest text-cyan-300 hover:text-white underline-offset-4 hover:underline disabled:opacity-60">
                      {busy === 'check' ? 'CHECKING…' : 'ANSWERED ALREADY? SEE MY ANSWER'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* 02 · Food for the hackathon (right, the same size) */}
          <div className="fs-card fs-food">
            <div className="fs-card-in">
              <div className="flex items-center gap-3">
                <span className="fs-step">02</span>
                <span className="fs-kicker"><UtensilsCrossed className="w-4 h-4" aria-hidden="true" /> Energon depot</span>
                <span className="flex-1 h-px bg-gradient-to-r from-amber-400/50 to-transparent" />
              </div>
              <div className="flex items-start justify-between gap-3">
                <h2 className="fs-h">Food</h2>
                <span className="fs-only">HACKATHON ONLY</span>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
                <div className="flex flex-col">
                  <span className="fs-price">₹100</span>
                  <span className="mt-1 text-[11px] font-mono tracking-widest text-amber-200/80">FOOD TOKENS · PAID AT THE HACKATHON VENUE</span>
                </div>
              </div>
              {/* the three meals in one row */}
              <ul className="fs-meal-row mt-4">
                {HACK_MEALS.map((m) => (
                  <li key={m.meal}>
                    <span className="fs-meal">{m.meal}</span>
                    <span className="text-[11px] font-mono text-slate-400">{m.when} · <b className="text-amber-300">{m.time}</b></span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[13px] text-slate-300 leading-snug"><b className="text-white">How it works:</b> pay ₹100 at the hackathon venue, collect your food tokens, show one at each meal.</p>

              {/* Food survey: only to count how many members need food */}
              <div className="fs-poll mt-auto">
                <div className="flex items-center justify-between gap-3">
                  <p className="fs-lbl !mb-0">FOOD SURVEY</p>
                  <span className="fs-count-tag">FOR COUNTING MEMBERS</span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-snug">This only counts how many members need food, so enough is arranged. You still pay ₹100 at the hackathon venue.</p>
                {!foodEditing && foodSaved?.answer ? (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2" role="status">
                    <p className="text-sm text-slate-200"><span className="text-emerald-400 font-bold">✓ Counted:</span> {foodSaved.answer.need ? 'you need food (lunch, dinner, breakfast).' : 'you do not need food.'}</p>
                    <button type="button" onClick={() => setFoodEditing(true)} className="tfb tfb-blue px-4 py-2 text-[11px] tracking-[0.2em]">CHANGE</button>
                  </div>
                ) : (
                  <>
                    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                      {([true, false] as const).map((v) => (
                        <button key={String(v)} type="button" aria-pressed={foodNeed === v} onClick={() => setFoodNeed(v)} className={`fs-choice fs-choice-gold ${foodNeed === v ? 'is-on' : ''}`}>
                          {v ? 'YES, I NEED FOOD' : 'NO'}
                        </button>
                      ))}
                      <button type="button" onClick={sendFood} disabled={foodBusy} className="tfb tfb-gold px-4 text-[11px] tracking-[0.2em] disabled:opacity-60">{foodBusy ? 'SAVING…' : 'SEND'}</button>
                    </div>
                    {foodErr && <p role="alert" className="mt-2 text-xs text-rose-300">{foodErr}</p>}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ============================ TIMELINE ============================ */
// Two timelines: the key dates (registration, then what runs on each day) and the hour-by-hour schedule, with
// the event days and the 24-hour hackathon on two tabs. Each has a big sticky title on the left and a rail on the
// right that fills in, node by node, as the visitor scrolls past it.
type TlGroup = { label: string; items: string[]; note?: string };
type TlItem = { when: string; title: string; text?: string; times?: [string, string][]; groups?: TlGroup[] };

const KEY_DATES: TlItem[] = [
  { when: '07 Dec', title: 'Registrations open', text: 'Passes go live on this site. Book early: workshop seats are limited.' },
  { when: '29 Jan', title: 'Registrations close', text: 'Last day to book a pass and choose your events.' },
  {
    when: '05 Feb', title: 'Day 1',
    times: [['09:30 AM', 'Inauguration'], ['10:30 AM', 'Hackathon']],
    groups: [
      { label: 'Workshop 1', items: ['AugmentX'], note: 'Hands-on Augmented Reality (AR / VR) · Mr. MUNIRATHINAM T, Assistant Professor' },
      { label: 'Technical events', items: ['Pitch Presentation', 'Poster Presentation'] },
      { label: 'Non-technical events', items: ['Photography', 'IPL Auction'] }
    ]
  },
  {
    when: '06 Feb', title: 'Day 2',
    groups: [
      { label: 'Workshop 2', items: ['CyberMotion'], note: 'Cyber Security in Autonomous Vehicles · Dr. VISHNU KUMAR K, Professor' },
      { label: 'Technical events', items: ['Paper Presentation', 'Project Presentation'] },
      { label: 'Non-technical events', items: ['Gaming Arena'] }
    ]
  }
];
const EVENT_DAY_SCHEDULE: TlItem[] = [
  { when: '09:30 – 10:00 AM', title: 'Inauguration' },
  { when: '10:00 AM', title: 'Technical events' },
  { when: '11:30 AM – 1:00 PM', title: 'Workshop' },
  { when: '1:00 PM', title: 'Lunch' },
  { when: '2:00 PM', title: 'Non-technical events' }
];
const HACKATHON_SCHEDULE: TlItem[] = [
  { when: '05 Feb · 10:00 AM', title: 'Hackathon starts' },
  { when: '1:00 PM', title: 'Lunch' },
  { when: '2:00 PM', title: 'Round 1', text: 'Idea presentation' },
  { when: '8:00 PM', title: 'Dinner' },
  { when: '06 Feb · 2:00 AM', title: 'Round 2', text: 'Elimination round' },
  { when: '7:00 AM', title: 'Breakfast' },
  { when: '8:00 AM', title: 'Round 3', text: 'Final prototype round' },
  { when: '11:00 AM', title: 'Closing ceremony' }
];

// Every section opens the same way: its number and name in gold between hazard stripes, then the title in the
// fest's condensed gold type (.sec-title). One heading system across the page, like a printed programme.
function SectionLabel({ n, children }: { n?: string; children: React.ReactNode }) {
  return (
    <div className="inline-flex items-center gap-3 sm:gap-4">
      <span className="pass-hatch" style={{ ['--c' as string]: '#facc15' }} aria-hidden="true" />
      <span className="lead-label text-xs sm:text-sm">{n && <span className="sec-n">{n}</span>}{children}</span>
      <span className="pass-hatch lead-hatch-r" style={{ ['--c' as string]: '#facc15' }} aria-hidden="true" />
    </div>
  );
}

// One rail. The fill and the lit nodes follow the scroll position directly (no React state per frame).
function TimelineRail({ items, compact }: { items: TlItem[]; compact?: boolean }) {
  const railRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      if (page2.restHidden) return;   // hidden (hero page, or a switch gliding): measuring it would lay it all out
      const line = window.innerHeight * 0.62;   // a node lights once it passes this line
      const r = rail.getBoundingClientRect();
      const nodes = rail.querySelectorAll<HTMLElement>('.tl-node');
      let fill = 0, last = 0;
      nodes.forEach((n) => {
        const y = n.getBoundingClientRect().top + 8 - r.top;
        const on = r.top + y <= line;
        n.parentElement!.classList.toggle('is-on', on);
        last = y;
      });
      // the fill runs down to the line, capped at the last node
      fill = Math.min(last, line - r.top);
      rail.style.setProperty('--tl-fill', `${Math.max(0, fill)}px`);
      rail.style.setProperty('--tl-end', `${Math.max(0, last - 8)}px`);   // the track stops at the last node
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', queue); window.removeEventListener('resize', queue); };
  }, [items]);
  return (
    <ol ref={railRef} className={`tl-rail ${compact ? 'tl-compact' : ''}`}>
      {items.map((it, i) => (
        <li key={`${it.when}-${i}`} className="tl-item">
          <span className="tl-node" aria-hidden="true" />
          <div className="tl-when">{it.when}</div>
          <div className="tl-body">
            <h3 className="tl-title">{it.title}</h3>
            {it.text && <p className="tl-text">{it.text}</p>}
            {it.times && (
              <ul className="tl-times">
                {it.times.map(([t, what]) => (
                  <li key={what}><span className="tl-t">{t}</span>{what}</li>
                ))}
              </ul>
            )}
            {it.groups && (
              <HudBox className="mt-4" inner="px-4 sm:px-5 py-1">
                <div className="tl-groups" style={{ ['--n' as string]: it.groups.length } as React.CSSProperties}>
                {it.groups.map((g) => (
                  <div key={g.label} className="tl-row">
                    <HudLabel>{g.label}</HudLabel>
                    <div className="min-w-0">
                      <div className="tl-names">
                        {g.items.map((x) => <span key={x} className="tl-name">{x}</span>)}
                      </div>
                      {g.note && <p className="tl-note">{g.note.split(' · ').map((part, k) => <span key={k} className="block">{part}</span>)}</p>}
                    </div>
                  </div>
                ))}
                </div>
              </HudBox>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function TimelineSection() {
  const [tab, setTab] = useState<'events' | 'hackathon'>('events');
  const head = (n: string, label: string, title: React.ReactNode, sub: React.ReactNode) => (
    <div className="tl-head">
      {/* same label as FEST PASSES / CHOOSE YOUR LEADER: gold hazard hatches either side */}
      <SectionLabel n={n}>{label}</SectionLabel>
      <h2 className="tl-big">{title}</h2>
      <div className="tl-sub">{sub}</div>
    </div>
  );
  return (
    <section id="timeline" aria-label="Timeline" className="tl-sec relative scroll-mt-24">
      <div className="relative px-4 sm:px-6 lg:px-8 max-w-6xl mx-auto pt-16 sm:pt-24">
        <div className="tl-block">
          {head('03', 'Timeline', <>KEY<br />DATES</>, <p>From registration to the two fest days, Feb 5 – 6, 2027. All times are in Indian Standard Time.</p>)}
          <TimelineRail items={KEY_DATES} />
        </div>
        <div className="tl-block pb-20 sm:pb-28">
          {head('04', 'Schedule', <>{tab === 'events' ? 'EVENT' : 'HACKATHON'}<br />SCHEDULE</>, (
            <>
              <div className="tl-tabs" role="tablist" aria-label="Schedule">
                {([['events', 'Event days'], ['hackathon', 'Hackathon']] as const).map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`tl-tab ${tab === k ? 'is-on' : ''}`}>
                    {label}
                  </button>
                ))}
              </div>
              <p>{tab === 'events' ? 'The same plan on Day 1 and Day 2.' : '24 non-stop hours, Feb 5 – 6.'}</p>
            </>
          ))}
          <TimelineRail key={tab} items={tab === 'events' ? EVENT_DAY_SCHEDULE : HACKATHON_SCHEDULE} compact />
        </div>
      </div>
    </section>
  );
}

// The tape's facts, read from the site's own data so they stay in step with the rest of the page.
function FactTape({ latest }: { latest?: string }) {
  const events = HEROES.reduce((n, h) => n + h.events.length, 0);
  const facts = [
    ...(latest ? [latest] : []),
    'Feb 5 – 6, 2027',
    '₹1,00,000+ prize pool',
    '24-hour hackathon',
    'Internships for hackathon winners',
    `${HEROES.length} arenas`,
    `${events} events`,
    'KPRIET, Coimbatore',
    'Get your Optimus ID on My Pass'
  ];
  // two copies side by side: the run slides by exactly one copy and loops without a seam
  const run = [...facts, ...facts];
  return (
    <div className="tape-wrap">
      <div className="tape" role="marquee" aria-label={facts.join('. ')}>
        <div className="tape-run" aria-hidden="true">
          {run.map((f, i) => <span key={i}>{f}</span>)}
        </div>
      </div>
    </div>
  );
}

// How to join, in four steps, with the two ways in beside them.
function JoinSteps({ onRegister, onMyPass }: { onRegister: () => void; onMyPass: () => void }) {
  const steps = [
    { t: 'Get your Optimus ID', d: 'Open My Pass, sign in with Google and fill in your name, college and mobile number.' },
    { t: 'Pick your pass', d: 'One-Day, Two-Day, Exclusive or Hackathon, then choose the events you will attend.' },
    { t: 'Hackathon? Add your team', d: 'Teams of 3 or 4. The leader registers and adds each teammate by Optimus ID and name.' },
    { t: 'Show your QR', d: 'One QR on My Pass for the gate and every event you booked. A screenshot works too.' }
  ];
  return (
    <section id="join" aria-labelledby="join-title" className="tl-sec relative scroll-mt-24">
      <div className="relative px-4 sm:px-6 lg:px-8 max-w-6xl mx-auto py-16 sm:py-24 grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 lg:gap-14 items-start">
        <div className="sec-col">
          <SectionLabel n="03">How to join</SectionLabel>
          <h2 id="join-title" className="sec-title">Register in<br />four steps</h2>
          <p className="mt-4 text-slate-300 text-sm sm:text-base max-w-md">
            Registration happens on this site. Every participant needs their own Optimus ID first, including each hackathon teammate.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button type="button" onClick={onRegister} className="tfb tfb-gold px-6 py-3.5 text-xs tracking-[0.2em]">Register now</button>
            <button type="button" onClick={onMyPass} className="tfb tfb-blue px-6 py-3.5 text-xs tracking-[0.2em]">My pass</button>
          </div>
        </div>
        <ol>
          {steps.map((st, i) => (
            <li key={st.t} className="join-step">
              <span className="join-n" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3 className="join-t">{st.t}</h3>
                <p className="join-d">{st.d}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// Gallery: the photos uploaded in the admin panel (Gallery tab), in its order, as chamfered frames with a gold edge.
// The first photo is the feature. Opening one shows its large version in a viewer (arrows / Escape / swipe).
// Nothing renders until the list has loaded and holds at least one photo.
function GallerySection() {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    if (!BACKEND_ENABLED) return;
    let stop = false;
    // after the page has settled: the grid's previews never compete with the first paint
    const go = () => fetchGallery().then((r) => { if (!stop) setItems(Array.isArray(r) ? r : []); }, () => {});
    const id = window.setTimeout(go, 1200);
    return () => { stop = true; clearTimeout(id); };
  }, []);
  if (!items.length) return null;
  // A few photos sit in a centred row; from four on they run in a strip that scrolls rightward, round and round.
  const moving = items.length >= 4;
  const frame = (g: GalleryItem, i: number, copy = false) => (
    <li key={(copy ? 'c-' : '') + g.id} className="gal-item" aria-hidden={copy || undefined}>
      <button type="button" className="gal-frame group" tabIndex={copy ? -1 : undefined} onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1}${g.caption ? `: ${g.caption}` : ''}`}>
        <img src={g.thumb} alt={g.caption || `OPTIMUS photo ${i + 1}`} loading="lazy" decoding="async" />
        {(g.caption || g.tag) && (
          <span className="gal-cap">
            {g.tag && <span className="gal-tag">{g.tag}</span>}
            {g.caption && <span className="gal-text">{g.caption}</span>}
          </span>
        )}
      </button>
    </li>
  );
  return (
    <section id="gallery" aria-labelledby="gallery-title" className="gal-sec relative scroll-mt-24 pb-16 sm:pb-24">
      <div className="relative px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pt-16 sm:pt-24">
        <div className="text-center mb-10 sm:mb-12 space-y-3">
          <SectionLabel>Gallery</SectionLabel>
          <h2 id="gallery-title" className="sec-title">Moments from the arena</h2>
          <p className="text-slate-300 text-sm sm:text-base">Frames from OPTIMUS, straight from the floor. Open a photo to see it full size.</p>
        </div>
      </div>
      {moving ? (
        <div className="gal-strip">
          {/* two copies side by side: the track slides one copy's width and loops without a seam */}
          <ul className="gal-track" style={{ ['--dur' as string]: `${Math.max(24, items.length * 6)}s` } as React.CSSProperties}>
            {items.map((g, i) => frame(g, i))}
            {items.map((g, i) => frame(g, i, true))}
          </ul>
        </div>
      ) : (
        <ul className="gal-row px-4">{items.map((g, i) => frame(g, i))}</ul>
      )}
      {open !== null && <GalleryViewer items={items} start={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

// Full-size viewer: the preview at once, the large version as soon as it arrives (cached for the visit).
const galleryCache = new Map<string, string>();
function GalleryViewer({ items, start, onClose }: { items: GalleryItem[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [, bump] = useState(0);
  const it = items[i];
  const go = (d: number) => setI((n) => (n + d + items.length) % items.length);
  useEffect(() => {
    lockUserScroll('viewer', true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => { lockUserScroll('viewer', false); window.removeEventListener('keydown', onKey); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (galleryCache.has(it.id)) return;
    let stop = false;
    fetchGalleryPhoto(it.id).then((src) => { if (src) { galleryCache.set(it.id, src); if (!stop) bump((n) => n + 1); } }, () => {});
    return () => { stop = true; };
  }, [it.id]);
  const touch = useRef<number | null>(null);
  return (
    createPortal(<div className="gal-view" role="dialog" aria-modal="true" aria-label="Photo viewer" onClick={onClose}
      onTouchStart={(e) => { touch.current = e.touches[0]?.clientX ?? null; }}
      onTouchEnd={(e) => { const x0 = touch.current; touch.current = null; const x1 = e.changedTouches[0]?.clientX; if (x0 != null && x1 != null && Math.abs(x1 - x0) > 50) go(x1 < x0 ? 1 : -1); }}>
      <figure className="gal-view-frame" onClick={(e) => e.stopPropagation()}>
        <img src={galleryCache.get(it.id) ?? it.thumb} alt={it.caption || `OPTIMUS photo ${i + 1}`} />
        <figcaption className="gal-view-cap">
          <span className="min-w-0">
            {it.tag && <span className="gal-tag">{it.tag}</span>}
            {it.caption && <span className="gal-text">{it.caption}</span>}
          </span>
          <span className="gal-count">{String(i + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}</span>
        </figcaption>
      </figure>
      {items.length > 1 && <>
        <button type="button" className="gal-nav gal-prev" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); go(-1); }}><ChevronLeft className="w-6 h-6" /></button>
        <button type="button" className="gal-nav gal-next" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); go(1); }}><ChevronRight className="w-6 h-6" /></button>
      </>}
      <button type="button" className="gal-close" aria-label="Close" onClick={onClose}><X className="w-5 h-5" /></button>
    </div>, document.body)
  );
}

// Contact the organisers, as an Autobot command dossier: the overall coordinators (set by the super admin in the admin
// panel, Events tab) as cards with a call key, then the venue. Home page only.
function ContactPerson({ c, fallbackRole, accent }: { c: Contact | null; fallbackRole: string; accent: 'gold' | 'cyan' }) {
  return (
    <div className={`dos-card dos-${accent}`}>
      <div className="min-w-0">
        <p className="dos-name">{c ? c.name : 'To be announced'}</p>
        <p className="dos-role">{c ? (c.role || fallbackRole) : fallbackRole}</p>
      </div>
      {c?.phone && (
        <a href={telHref(c.phone)} className="dos-call" aria-label={`Call ${c.name}, ${c.phone}`}>
          <Phone className="w-3.5 h-3.5" /> {c.phone}
        </a>
      )}
    </div>
  );
}

function ContactSection() {
  const groups = [
    { title: 'Faculty coordinators', people: OVERALL.faculty, size: OVERALL_FACULTY, role: 'Faculty coordinator', accent: 'cyan' as const },
    { title: 'Student coordinators', people: OVERALL.students, size: OVERALL_STUDENTS, role: 'Student coordinator', accent: 'gold' as const }
  ];
  return (
    <section id="contact" aria-labelledby="contact-title" className="tl-sec relative scroll-mt-24">
      <div className="relative px-4 sm:px-6 lg:px-8 max-w-6xl mx-auto py-16 sm:py-24">
        {/* the section label sits above the dossier, like every other section's */}
        <div className="text-center mb-6 sm:mb-8"><SectionLabel n="07">Contact</SectionLabel></div>
        <div className="dossier">
          {/* Header: title and the department */}
          <div>
            <div className="sec-col min-w-0">
              <h2 id="contact-title" className="sec-title !mt-0">Contact the organisers</h2>
              <p className="dos-sub">Department of Computer Science and Engineering · KPR Institute of Engineering and Technology</p>
            </div>
          </div>
          <div className="dos-rule" aria-hidden="true" />
          {groups.map((g) => {
            // Until the super admin fills them in, the cards say so (one per slot).
            const cards: (Contact | null)[] = g.people.length ? g.people : Array.from({ length: g.size }, () => null);
            return (
              <div key={g.title} className="mt-7 first-of-type:mt-0">
                <p className={`dos-group dos-${g.accent}`}><i aria-hidden="true" />{g.title}</p>
                <div className="dos-grid">
                  {cards.map((c, i) => <ContactPerson key={c ? c.name + i : i} c={c} fallbackRole={g.role} accent={g.accent} />)}
                </div>
              </div>
            );
          })}
          <div className="dos-rule mt-8" aria-hidden="true" />
          {/* Venue strip */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs font-mono font-bold tracking-[0.18em] uppercase">
            <span className="inline-flex items-center gap-2 text-slate-200"><MapPin className="w-4 h-4 text-amber-400 shrink-0" /> KPR Institute of Engineering and Technology</span>
            <span className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span className="text-slate-500">Coimbatore, Tamil Nadu</span>
              <a href={VENUE_MAP} target="_blank" rel="noopener noreferrer" className="text-amber-300 hover:underline">Get directions</a>
              <a href={FEST_ICS} download="optimus27.ics" className="inline-flex items-center gap-1.5 text-cyan-300 hover:underline"><CalendarPlus className="w-3.5 h-3.5" /> Add to calendar</a>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function FaqSection() {
  const [open, setOpen] = useState(0);
  // Real doubts people have before and during the fest: how to sign up, pay, choose and change, get in, and
  // what happens when something on the site does not work. Answers only use what the site and its rules do.
  const faqs: { q: string; a: React.ReactNode }[] = [
    {
      q: 'How do I register, step by step?',
      a: <>1) Open <span className="text-slate-100 font-semibold">My Pass</span> and sign in with Google. 2) Fill in your name (in capital letters), college and 10-digit mobile number to get your Optimus ID. 3) Press <span className="text-slate-100 font-semibold">Register</span>, pick a pass and the events you want, and submit. Your booking then appears on My Pass.</>
    },
    {
      q: 'The site asks me for an Optimus ID before I can register. Why?',
      a: <>Every registration, team entry, gate scan and certificate is tied to your Optimus ID (for example OPT27-4821), so it has to exist first. It takes a minute from My Pass, and you only ever need one.</>
    },
    {
      q: 'Which pass should I pick?',
      a: <span className="block space-y-1.5">
        <span className="block"><span className="text-slate-100 font-semibold">One-Day</span>: one presentation, one workshop and one non-technical event on the day you choose.</span>
        <span className="block"><span className="text-slate-100 font-semibold">Two-Day</span>: two of each across Feb 5 and 6.</span>
        <span className="block"><span className="text-slate-100 font-semibold">Exclusive</span>: every event except the hackathon.</span>
        <span className="block"><span className="text-slate-100 font-semibold">Hackathon</span>: the 24-hour hackathon only, for your whole team.</span>
      </span>
    },
    {
      q: 'Can I join the hackathon and also attend other events?',
      a: <>Yes. The Hackathon pass and one fest pass (One-Day, Two-Day or Exclusive) can be held together. You can hold only one fest pass, and be in only one hackathon team. Keep in mind the hackathon runs non-stop from Feb 5, 10:00 AM to Feb 6, 11:00 AM.</>
    },
    {
      q: 'Can I change my events or pass after registering?',
      a: <>Not from the website: a submitted registration cannot be edited, so check your pass, day and events before you confirm. For a genuine change, speak to the organisers.</>
    },
    {
      q: 'How do we register a hackathon team?',
      a: <>Teams have 3 or 4 members and a mentor (optional). Every teammate first gets their own Optimus ID; then the team leader registers the team and adds each teammate by Optimus ID and name (they must match). The pass is priced per member.</>
    },
    {
      q: 'How do I get in on the day?',
      a: <>Open <span className="text-slate-100 font-semibold">My Pass</span> on your phone and show your QR at the gate, then again at each event you booked. It is one QR for everything and it never changes, so a screenshot works too, even without internet. Only scanned events count for certificates.</>
    },
    {
      q: 'My Pass is not showing my QR or my booking. What do I do?',
      a: <>Make sure you are signed in with the same Google account you registered with, and that you are online. Reload the page. If your booking still does not show, you may not have submitted the registration: open Register again and check.</>
    },
    {
      q: 'What should I bring?',
      a: <>Your phone with My Pass, and a laptop for the hackathon and the workshops. Hackathon teams bring their own laptops and dev kits; poster presenters bring a printed copy of their poster.</>
    },
    {
      q: 'Are food and Wi-Fi provided during the hackathon?',
      a: <>Lunch, dinner and breakfast are served during the 24-hour hackathon for ₹100: pay at the hackathon venue and collect your food tokens. Refreshments through the day and night and Wi-Fi are provided. Food tokens and the accommodation survey are on the Food &amp; Stay page; the hour-by-hour plan is in the Timeline section.</>
    },
    {
      q: 'How do certificates work?',
      a: <>After the fest, open the Certificate page with your Optimus ID and download a certificate for every event where your QR was scanned. Workshops give a certificate on full attendance.</>
    }
  ];
  return (
    <section id="faq" className="faq-sec relative scroll-mt-24 overflow-hidden">
      <div className="faq-bg absolute inset-0 pointer-events-none" aria-hidden="true" />
      <div className="relative px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto pt-16 pb-24 sm:pt-20 sm:pb-28">
        <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-12 space-y-3">
          <SectionLabel n="08">FAQ</SectionLabel>
          <h2 className="sec-title">Questions</h2>
          <p className="text-slate-300 text-sm sm:text-base">Doubts about registering, the website or the fest, answered.</p>
        </div>
        <div className="space-y-3">
          {faqs.map((f, i) => {
            const on = open === i;
            return (
              <div key={f.q} className={`faq-item ${on ? 'is-open' : ''}`}>
                <button
                  type="button"
                  className="faq-q w-full flex items-center gap-4 sm:gap-6 text-left px-5 sm:px-7 py-5"
                  aria-expanded={on}
                  aria-controls={`faq-a-${i}`}
                  onClick={() => setOpen(on ? -1 : i)}
                >
                  <span className="faq-num">{String(i + 1).padStart(2, '0')}</span>
                  <span className="flex-1 font-semibold text-[15px] sm:text-lg text-slate-100">{f.q}</span>
                  <span className="faq-key" aria-hidden="true"><i /><i /></span>
                </button>
                <div id={`faq-a-${i}`} role="region" className="faq-a">
                  <div className="overflow-hidden">
                    <p className="pl-[4.75rem] sm:pl-[6.35rem] pr-5 sm:pr-16 pb-6 text-sm sm:text-[15px] leading-relaxed text-slate-300">{f.a}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function PrizePoolSection() {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  const TARGET = 100000;
  // counts up once per browser session; after that the final figure just shows
  const [count, setCount] = useState(() => (countedUp.has('pool:overall') ? TARGET : 0));

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The count runs the first time the section is on screen (from ₹0 up to ₹1,00,000), once per visit; after
    // that the section shows the final figure.
    let raf = 0, safety = 0, running = false, inView = false;
    const run = () => {
      if (running || page2.hidden || page2.restHidden) return;
      running = true;
      setShown(true);
      cancelAnimationFrame(raf);
      if (reduce || countedUp.has('pool:overall')) { setCount(TARGET); return; }
      markCounted('pool:overall');
      const DUR = 900, t0 = performance.now();
      const tick = (now: number) => {
        const p = Math.min((now - t0) / DUR, 1);
        setCount(Math.round(TARGET * (1 - Math.pow(1 - p, 3))));   // easeOutCubic
        if (p < 1) raf = requestAnimationFrame(tick); else setCount(TARGET);
      };
      raf = requestAnimationFrame(tick);
      // Safety net: if rAF is throttled (e.g. backgrounded), land on the final value.
      clearTimeout(safety);
      safety = window.setTimeout(() => setCount(TARGET), DUR + 400);
    };
    // in view: 30% of the section showing (it runs once; scrolling away and back does not replay it). The section
    // can come into view while the techno-fest page is still sliding in (run() waits then), so until it has run it
    // checks again a few times a second instead of waiting for the next crossing.
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      inView = e.intersectionRatio >= 0.3;
      if (inView) run();
    }, { threshold: [0, 0.3] });
    io.observe(node);
    const retry = window.setInterval(() => { if (running) clearInterval(retry); else if (inView) run(); }, 250);
    return () => { io.disconnect(); clearInterval(retry); cancelAnimationFrame(raf); clearTimeout(safety); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const done = count >= TARGET;
  const amount = '₹' + count.toLocaleString('en-IN');

  return (
    <section
      ref={ref}
      id="prize-pool"
      aria-label="Overall prize pool: one lakh rupees and above"
      className={`prize-sec relative z-10 overflow-hidden scroll-mt-20 pt-16 pb-10 sm:pt-24 sm:pb-12 px-4 ${shown ? 'prize-in' : 'prize-pre'}`}
    >
      {/* Backdrop — "the AllSpark vault": dark Cybertron steel lit gold from the centre, a giant
          vault-door mechanism turning slowly behind the trophy, energon light pillars, a faint
          glyph wall and a glowing grid floor. Transform-only motion, so it stays smooth. */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_55%_at_50%_28%,#2a1d06_0%,#0b0f1c_55%,#03050b_100%)]" />
        <div className="pv-glyphs absolute inset-0 opacity-[0.08]" />
        {/* Seam: the top fades from the techno-fest section's dark steel, and its hex grid carries on and dissolves */}
        <div className="absolute inset-x-0 top-0 h-[22rem] bg-gradient-to-b from-[#03050b] via-[#03050b]/70 to-transparent" />

        <div className="pv-beam absolute bottom-0 left-[8%] w-[18vw] max-w-[220px] h-[85%]" />
        <div className="pv-beam pv-beam-r absolute bottom-0 right-[8%] w-[18vw] max-w-[220px] h-[85%]" />
        {/* Vault-door chakra: kept behind the headline only, dimmed and faded out above the hackathon podium */}
        <div className="pv-vault-wrap absolute inset-0 opacity-70">
        <svg className="pv-vault absolute left-1/2 top-[13rem] sm:top-[15rem] w-[min(120vw,980px)] h-auto" viewBox="0 0 400 400" fill="none">
          <circle cx="200" cy="200" r="196" stroke="rgba(250,204,21,.28)" strokeWidth="1.2" />
          <circle cx="200" cy="200" r="186" stroke="rgba(250,204,21,.16)" strokeWidth="7" strokeDasharray="3 9" />
          <circle cx="200" cy="200" r="168" stroke="rgba(148,197,255,.16)" strokeWidth="1" strokeDasharray="60 18 8 18" />
          <g stroke="rgba(250,204,21,.14)" strokeWidth="1">
            {Array.from({ length: 12 }, (_, i) => {
              const a = (i / 12) * Math.PI * 2;
              return <line key={i} x1={200 + Math.cos(a) * 120} y1={200 + Math.sin(a) * 120} x2={200 + Math.cos(a) * 164} y2={200 + Math.sin(a) * 164} />;
            })}
          </g>
        </svg>
        <svg className="pv-vault pv-vault-in absolute left-1/2 top-[13rem] sm:top-[15rem] w-[min(78vw,640px)] h-auto" viewBox="0 0 400 400" fill="none">
          <circle cx="200" cy="200" r="190" stroke="rgba(250,204,21,.3)" strokeWidth="2" strokeDasharray="120 30" />
          <circle cx="200" cy="200" r="176" stroke="rgba(34,211,238,.18)" strokeWidth="1" />
        </svg>
        </div>
        <div className="pv-floor absolute inset-x-0 bottom-0 h-[38%]" />
        {/* Bottom seam: floor and light pillars dissolve into the events section's dark steel (no hard edge) */}
        <div className="absolute inset-x-0 bottom-0 h-40 sm:h-56 bg-gradient-to-b from-transparent via-[#03050b]/75 to-[#03050b]" />
        {/* Energon conduit, part 2: continues from the section above and feeds the trophy */}
        <div className="pv-conduit absolute left-1/2 top-0 h-16 sm:h-24" aria-hidden="true"><i /><i /></div>
      </div>
      <div className="prize-glow absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2 w-[min(64vw,540px)] h-[min(64vw,540px)] rounded-full pointer-events-none" aria-hidden="true" />
      {PRIZE_MOTES.map((m, i) => (
        <span key={i} className="prize-mote absolute rounded-full" aria-hidden="true"
          style={{ left: `${m.left}%`, top: `${m.top}%`, width: m.size, height: m.size,
                   animationDuration: `${m.dur}s`, animationDelay: `${m.delay}s` }} />
      ))}

      <div className="relative max-w-4xl mx-auto flex flex-col items-center text-center">
        <div className="mt-8 sm:mt-6 mb-6 sm:mb-8 space-y-3">
          <SectionLabel>Rewards</SectionLabel>
          <h2 className="sec-title">Prize pool</h2>
        </div>
        {/* Trophy — assembles transformer-style on reveal, then a mechanical 3D idle */}
        <div className="prize-trophy" aria-hidden="true">
          <div className="tr-3d">
            <svg viewBox="0 0 200 220" width="150" height="165" className="block w-[clamp(120px,22vw,190px)] h-auto">
              <defs>
                <linearGradient id="goldCup" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#fff3b0" /><stop offset="0.4" stopColor="#f6c945" />
                  <stop offset="0.72" stopColor="#d99a1c" /><stop offset="1" stopColor="#a86f0e" />
                </linearGradient>
                <linearGradient id="goldRim" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#b9820f" /><stop offset="0.5" stopColor="#ffe794" /><stop offset="1" stopColor="#b9820f" />
                </linearGradient>
                <radialGradient id="base" cx="0.5" cy="0.3" r="0.8">
                  <stop offset="0" stopColor="#2a2f3a" /><stop offset="1" stopColor="#0a0d14" />
                </radialGradient>
              </defs>
              {/* handles swing out from the cup */}
              <path className="tr-hL" d="M44 54 C14 54 14 104 54 108" fill="none" stroke="url(#goldRim)" strokeWidth="9" strokeLinecap="round" />
              <path className="tr-hR" d="M156 54 C186 54 186 104 146 108" fill="none" stroke="url(#goldRim)" strokeWidth="9" strokeLinecap="round" />
              {/* the cup turns up from upside down onto the stem */}
              <g className="tr-cup">
                <path d="M48 46 H152 V72 C152 112 128 134 100 134 C72 134 48 112 48 72 Z" fill="url(#goldCup)" stroke="#8a5c08" strokeWidth="1.5" />
                <rect x="44" y="40" width="112" height="10" rx="5" fill="url(#goldRim)" />
                <path d="M70 58 Q72 96 100 112" fill="none" stroke="#fff6cf" strokeWidth="4" strokeLinecap="round" opacity="0.65" />
              </g>
              {/* lock flash: sparks when the last part clicks in */}
              <g className="tr-sparks" stroke="#fde68a" strokeWidth="3" strokeLinecap="round">
                {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
                  const r = (a * Math.PI) / 180;
                  return <line key={a} x1={100 + Math.cos(r) * 86} y1={96 + Math.sin(r) * 86} x2={100 + Math.cos(r) * 100} y2={96 + Math.sin(r) * 100} />;
                })}
              </g>
              {/* the stem extends up out of the base */}
              <rect className="tr-stem" x="92" y="134" width="16" height="22" fill="url(#goldCup)" />
              {/* the base unfolds first */}
              <g className="tr-base">
                <path d="M74 156 H126 L120 170 H80 Z" fill="url(#goldCup)" stroke="#8a5c08" strokeWidth="1" />
                <ellipse cx="100" cy="188" rx="66" ry="16" fill="url(#base)" />
                <rect x="64" y="172" width="72" height="12" rx="4" fill="url(#goldRim)" />
              </g>
              {/* star pops last */}
              <path className="tr-star" d="M100 74 l5.3 10.8 11.9 1.7 -8.6 8.4 2 11.9 -10.6 -5.6 -10.6 5.6 2 -11.9 -8.6 -8.4 11.9 -1.7 Z" fill="#fff6cf" opacity="0.9" />
              <g className="prize-sweep"><rect x="0" y="0" width="60" height="220" fill="url(#goldRim)" opacity="0.5" /></g>
            </svg>
          </div>
        </div>

        <p className="prize-rise prize-eyebrow mt-6 text-xs sm:text-sm font-mono font-bold tracking-[0.5em] text-amber-300/90 uppercase" style={{ animationDelay: '.1s' }}>
          The Battle for Glory
        </p>
        <div className="prize-rise relative" style={{ animationDelay: '.22s' }}>
          <div className="prize-amount gold-text font-black leading-none tracking-tight" style={{ fontSize: 'clamp(3rem, 13vw, 8rem)' }}>
            {amount}<span className={`prize-plus ${done ? 'prize-plus-on' : ''}`}>+</span>
          </div>
          <span className="prize-heading-sweep" aria-hidden="true" />
        </div>
        <h2 className="prize-rise metal-text font-black uppercase tracking-[0.18em] mt-2" style={{ fontSize: 'clamp(1.1rem, 3.4vw, 2rem)', animationDelay: '.34s' }}>
          Overall Prize Pool
        </h2>

        {/* Hackathon podium: 2nd · WINNER · 3rd */}
        <div className="prize-rise mt-14 sm:mt-16 w-full" style={{ animationDelay: '.5s' }}>
          <div className="flex items-center justify-center gap-3">
            <span className="h-2 w-2 rotate-45 bg-amber-400" />
            <h3 className="text-lg sm:text-2xl font-black uppercase tracking-wide text-amber-300" style={{ fontStretch: '110%' }}>BUMBLEBEE HACKATHON</h3>
            <span className="h-2 w-2 rotate-45 bg-amber-400" />
          </div>
          <div className="mt-6 sm:mt-8 grid grid-cols-3 items-end gap-2 sm:gap-8">
            {[
              { rank: '2ND PLACE', amt: 20000, cls: 'pz-silver', size: 'clamp(1.6rem, 6vw, 4rem)', lift: '' },
              { rank: 'WINNER', amt: 30000, cls: 'pz-gold', size: 'clamp(2.1rem, 8.5vw, 5.75rem)', lift: 'pb-4 sm:pb-8' },
              { rank: '3RD PLACE', amt: 10000, cls: 'pz-bronze', size: 'clamp(1.6rem, 6vw, 4rem)', lift: '' }
            ].map((pz) => (
              <div key={pz.rank} className={`flex flex-col items-center ${pz.lift}`}>
                <span className={`font-plex text-[10px] sm:text-xs font-bold tracking-[0.35em] ${pz.rank === 'WINNER' ? 'text-amber-300' : 'text-slate-300'}`}>{pz.rank}</span>
                <span className="mt-1 mb-2 h-px w-10 sm:w-16 bg-gradient-to-r from-transparent via-amber-400/70 to-transparent" aria-hidden="true" />
                <span className={`${pz.cls} font-black leading-none tabular-nums`} style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', fontSize: pz.size }}>
                  <CountUp id={`pz:${pz.rank}`} value={pz.amt} delay={pz.rank === 'WINNER' ? 0 : 80} dur={900} />
                </span>
              </div>
            ))}
          </div>
          {/* Career opportunity for the hackathon's prize winners, on top of the cash */}
          <div className="mt-10 sm:mt-12 flex justify-center">
            <HudBox label="Career opportunity" inner="px-5 sm:px-7 py-4 sm:py-5" className="w-full max-w-2xl text-left">
              <p className="intern-title mt-2">Internship opportunities</p>
              <p className="intern-sub">for the hackathon prize winners</p>
            </HudBox>
          </div>
        </div>

        {/* Technical / non-technical events: chamfered Cybertron plates */}
        <div className="prize-rise mt-14 sm:mt-16 grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 w-full max-w-3xl" style={{ animationDelay: '.62s' }}>
          {[
            { title: 'TECHNICAL EVENTS', note: 'Presentations', accent: 'text-cyan-300', dot: 'bg-cyan-400', prizes: [5000, 3000, 2000] },
            { title: 'NON-TECHNICAL EVENTS', note: 'Photography · Gaming · IPL Auction', accent: 'text-fuchsia-300', dot: 'bg-fuchsia-400', prizes: [1500, 1000, 500] }
          ].map((ev) => (
            <div key={ev.title} className="tf-stat h-full" style={{ ['--k' as string]: 0, opacity: 1, transform: 'none' }}>
              {/* h-full: the dark panel fills the whole plate, so the gold edge layer never shows below it */}
              <div className="tf-stat-in h-full px-5 sm:px-6 py-5 text-left">
                <div className="flex items-center gap-2.5">
                  <span className={`h-2 w-2 rotate-45 ${ev.dot}`} />
                  <h3 className={`text-base sm:text-lg font-black uppercase tracking-wide whitespace-nowrap ${ev.accent}`} style={{ fontStretch: '110%' }}>{ev.title}</h3>
                </div>
                <p className="mt-1.5 text-sm text-slate-400">{ev.note}</p>
                {/* Size steps down 1st → 2nd → 3rd so the top prize reads first */}
                <div className="mt-5 space-y-3">
                  {ev.prizes.map((amt, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-3 border-b border-slate-800/80 pb-3 last:border-0 last:pb-0">
                      <span className={`text-sm font-bold uppercase tracking-wider ${i === 0 ? 'text-amber-300' : 'text-slate-400'}`}>
                        {['1st Prize', '2nd Prize', '3rd Prize'][i]}
                      </span>
                      <span
                        className={`font-black leading-none tabular-nums ${['pz-gold', 'pz-silver', 'pz-bronze'][i]}`}
                        style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', fontSize: ['clamp(2.4rem, 5vw, 3.1rem)', 'clamp(1.7rem, 3.4vw, 2.1rem)', 'clamp(1.35rem, 2.6vw, 1.6rem)'][i] }}
                      >
                        <CountUp id={`pz:${ev.title}:${i}`} value={amt} delay={i * 70} />
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Quiet footnote, in the same low-key style as "Excludes GST" on the passes */}
        <p className="prize-rise mt-6 max-w-2xl text-[11px] sm:text-xs tracking-wide leading-relaxed text-slate-500" style={{ animationDelay: '.74s' }}>
          The prize pool is not fixed. It may increase or decrease based on registration count and sponsorships, and more prizes and special awards may be added.
        </p>
      </div>
    </section>
  );
}

/* Small L-shaped HUD corner brackets used on the tactical panels. */
function HudCorners({ accent = 'cyan' }: { accent?: 'cyan' | 'amber' }) {
  const c = accent === 'amber' ? 'border-amber-400/60' : 'border-cyan-400/60';
  return (
    <>
      <span className={`absolute top-0 left-0 w-2.5 h-2.5 border-t border-l ${c}`} />
      <span className={`absolute top-0 right-0 w-2.5 h-2.5 border-t border-r ${c}`} />
      <span className={`absolute bottom-0 left-0 w-2.5 h-2.5 border-b border-l ${c}`} />
      <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 border-b border-r ${c}`} />
    </>
  );
}

/* ============================ APP ================================= */
export default function App() {
  const [activeHero, setActiveHero] = useState<string | null>(heroFromHash);
  // Certificate and My Pass are their own pages (#certificate, #mypass), so Back/Forward and shared links work.
  // Click burst: gold/cyan sparks at the pointer on every click (skipped for reduce-motion).
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const COLORS = ['#facc15', '#fbbf24', '#fde68a', '#22d3ee', '#ffffff'];
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const burst = document.createElement('div');
      burst.className = 'click-burst';
      burst.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      burst.innerHTML = '<span class="cb-ring"></span>';
      const n = 10;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
        const d = 22 + Math.random() * 18;
        const sp = document.createElement('span');
        sp.className = i % 3 === 0 ? 'cb-spark cb-shard' : 'cb-spark';
        sp.style.background = COLORS[i % COLORS.length];
        sp.style.setProperty('--dx', `${Math.cos(a) * d}px`);
        sp.style.setProperty('--dy', `${Math.sin(a) * d}px`);
        sp.style.setProperty('--rot', i % 3 === 0 ? '45deg' : '0deg');
        burst.appendChild(sp);
      }
      document.body.appendChild(burst);
      window.setTimeout(() => burst.remove(), 600);
    };
    window.addEventListener('pointerdown', onDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);
  const [subPage, setSubPage] = useState<SubPage>(subPageFromHash);
  // With the backend, the last profile is kept on this device until sign-out so My Pass and the header never
  // flash back to "sign in" while the session is being restored or the connection is slow.
  const [profile, setProfile] = useState<Profile | null>(BACKEND_ENABLED ? cachedProfile : currentProfile);
  // Home is two pages: the hero on its own (nothing to scroll to) and, after EXPLORE, the rest of the
  // site starting at the techno-fest headline. 'opening' is the first-time timed transition between them.
  const [homePhase, setHomePhase] = useState<'hero' | 'opening' | 'explored' | 'closing'>('hero');
  page2.hidden = homePhase === 'hero';
  page2.restHidden = homePhase !== 'explored';
  // Lay the hidden second page out once while the loading / entry screen covers everything, then hide it
  // with its layout kept: the first EXPLORE then has nothing to build.
  const [page2Primed, setPage2Primed] = useState(false);
  useEffect(() => {
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setPage2Primed(true)); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, []);
  const homePhaseRef = useRef(homePhase);
  homePhaseRef.current = homePhase;
  const snapTop = useRef(false);        // jump to the top once the explored layout is in
  const heroSince = useRef(0);          // when the hero page last came up (HOME): scroll momentum right after is ignored
  // Back / Forward (and a typed address) show the page the address names: a sub-page, a leader page or home.
  useEffect(() => {
    const sync = () => {
      setSubPage(subPageFromHash());
      const k = heroFromHash();
      setActiveHero((cur) => {
        if (k !== cur) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return k;
      });
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); };
  }, []);
  // Leaving a sub-page or a leader page drops its hash so the home page shows again.
  const leaveSubPage = () => {
    if (subPageFromHash() || heroFromHash()) history.pushState(null, '', window.location.pathname + window.location.search);
    setSubPage(null);
  };
  // First visit to each hero plays the transformation sequence (3D assembly + HUD).
  const visitedRef = useRef<Set<string>>(new Set());
  const [intro, setIntro] = useState<{ key: string; id: number } | null>(null);
  useEffect(() => {
    if (!intro) return;
    const id = setTimeout(() => setIntro(null), 4600);
    return () => clearTimeout(id);
  }, [intro]);
  // Opened from "← SITE" in the admin panel or the scanner: straight onto the home page, no ENTER screen.
  // The music stays off then (it needs the ENTER click to start); the AUDIO pill turns it on.
  const [skipGate] = useState(peekSkipGate);
  useEffect(() => { clearSkipGate(); }, []);
  const [soundEnabled, setSoundEnabled] = useState(!skipGate);
  // Entry screen: its click is the user gesture browsers require before any audio can play.
  const [gate, setGate] = useState<'show' | 'leaving' | 'gone'>(skipGate ? 'gone' : 'show');
  // Build the heavy 3D scene just after the entry screen has painted, so the logo
  // appears instantly instead of waiting behind the scene construction. A timer (not
  // requestAnimationFrame) is used so it also fires on a hidden/background tab.
  const [mount3D, setMount3D] = useState(false);
  const heroTitleRef = useRef<HTMLHeadingElement>(null);   // home hero "OPTIMUS '27"
  const burstRef = useRef<HTMLDivElement>(null);           // the title that flies in on ENTER
  useEffect(() => {
    // The entry insignia's onLoad mounts the 3D scene once the logo has painted, so the
    // heavy scene build never delays the ENTER button. This is only a fallback.
    const id = window.setTimeout(() => setMount3D(true), 1400);
    return () => clearTimeout(id);
  }, []);
  // Loading order, so nothing janks in front of the user: the static HTML splash (logo + title,
  // no JS needed) stays up while the insignia is decoded AND the heavy 3D scene is built behind it.
  // Only then does the entry screen reveal, with the logo and title rising together, and ENTER
  // finds the scene already built — no build work lands on top of an animation.
  const [logoReady, setLogoReady] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [assetsReady, setAssetsReady] = useState(false);
  const gateReady = logoReady && sceneReady && assetsReady;
  // Opened from "← SITE" or Back from the scanner / admin panel: no loading screen, but the 3D arena takes a moment to
  // build, so a short cover (insignia and a light bar) hides the bare page until it is ready. At least 0.5 s so it
  // never flashes, at most 3 s.
  const [coverUp, setCoverUp] = useState(skipGate);
  const coverFrom = useRef(performance.now());
  useEffect(() => {
    if (!coverUp) return;
    if (sceneReady) {
      const id = window.setTimeout(() => setCoverUp(false), Math.max(150, 500 - (performance.now() - coverFrom.current)));
      return () => clearTimeout(id);
    }
    const cap = window.setTimeout(() => setCoverUp(false), 3000);
    return () => clearTimeout(cap);
  }, [coverUp, sceneReady]);
  const [coverGone, setCoverGone] = useState(!skipGate);
  useEffect(() => { if (!coverUp && !coverGone) { const id = window.setTimeout(() => setCoverGone(true), 700); return () => clearTimeout(id); } }, [coverUp, coverGone]);
  useEffect(() => {
    const im = new Image();
    im.src = BASE + 'assets/logo-hd.webp';
    const ready = () => setLogoReady(true);
    im.decode().then(ready, ready);
    const id = window.setTimeout(ready, 1500);   // never hold the page on a slow network
    // Everything else the site shows, fetched and decoded behind the loading screen too: the web fonts and the
    // page's pictures (the leaders, the roster wall, the college logo), so no text reflows and no picture pops in
    // later. Capped at 4 s so a slow network never holds the page.
    const decode = (f: string) => { const i = new Image(); i.src = BASE + f; return i.decode().catch(() => undefined); };
    let assetsDone = false;
    const assetsOk = () => { if (!assetsDone) { assetsDone = true; setAssetsReady(true); } };
    Promise.all([
      document.fonts?.ready.catch(() => undefined),
      ...['assets/kpr-hd.png',
        ...['bumblebee', 'megatron', 'ratchet', 'shockwave'].map((k) => `assets/bots/${k}.webp`)].map(decode)
    ]).then(assetsOk, assetsOk);
    const assetsCap = window.setTimeout(assetsOk, 4000);
    setMount3D(true);                            // start the 3D build now, under the splash
    const sceneFallback = window.setTimeout(() => setSceneReady(true), 12000);   // no WebGL / hidden tab: never hold the page longer (the scene calibrates itself before this)
    return () => { clearTimeout(id); clearTimeout(sceneFallback); clearTimeout(assetsCap); };
  }, []);
  // The HTML intro (index.html) shows for at least INTRO_MIN, and keeps spinning until the logo and
  // 3D scene are ready. Then it fades out and the entry screen starts its own reveal.
  const [introDone, setIntroDone] = useState(() => !document.getElementById('splash'));
  useEffect(() => {
    if (!gateReady) return;
    const s = document.getElementById('splash');
    if (!s) { setIntroDone(true); return; }
    const INTRO_MIN = 1800;   // long enough for the headlights to come on and the gauge to climb
    const started = (window as Window & { __introStart?: number }).__introStart ?? 0;
    const wait = Math.max(0, INTRO_MIN - (performance.now() - started));
    let removeId = 0;
    const outId = window.setTimeout(() => {
      s.classList.add('sp-out');
      setIntroDone(true);
      removeId = window.setTimeout(() => s.remove(), 900);
    }, wait);
    return () => { clearTimeout(outId); clearTimeout(removeId); };
  }, [gateReady]);
  // Becomes true as the entry screen starts to open: resumes the 3D scene and eases the site in.
  const [entered, setEntered] = useState(skipGate);
  useEffect(() => installSmoothWheel(), []);
  // ?fps in the address: a small frame-rate readout (bottom left) to check smoothness on a real device.
  // FPS over the last half second, and the slowest frame of the last switch between home and the techno-fest page.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('fps')) return;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;padding:6px 9px;font:700 12px/1.35 ui-monospace,monospace;' +
      'color:#fde68a;background:rgba(0,0,0,.78);border:1px solid #facc15;pointer-events:none;white-space:pre';
    document.body.appendChild(box);
    let raf = 0, last = performance.now(), n = 0, acc = 0, worst = 0, sw: { n: number; t: number; worst: number } | null = null;
    let lastSwitch = '–';
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = t - last;
      last = t;
      n++; acc += dt; worst = Math.max(worst, dt);
      const gliding = tfDrive.on || sceneGate.glide;
      if (gliding) { sw ??= { n: 0, t: 0, worst: 0 }; sw.n++; sw.t += dt; sw.worst = Math.max(sw.worst, dt); }
      else if (sw) { lastSwitch = `${Math.round((1000 * sw.n) / sw.t)} fps, slowest ${Math.round(sw.worst)} ms`; sw = null; }
      if (acc >= 500) {
        box.textContent = `${Math.round((1000 * n) / acc)} fps (slowest ${Math.round(worst)} ms)\nlast switch: ${lastSwitch}\n${innerWidth}×${innerHeight} @${devicePixelRatio}x ${document.documentElement.className.match(/tier-\w+/)?.[0] ?? ''}`;
        n = 0; acc = 0; worst = 0;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); box.remove(); };
  }, []);
  // Which event's briefing a leader page shows (its tabs); back to the first on every leader.
  const [evTab, setEvTab] = useState(0);
  useEffect(() => { setEvTab(0); }, [activeHero]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // The phone menu: the page behind it stays put while it is open (a swipe on the menu used to scroll the site
  // underneath), and Escape or a tap outside it closes it.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    lockUserScroll('menu', true);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { lockUserScroll('menu', false); window.removeEventListener('keydown', onKey); };
  }, [mobileMenuOpen]);
  // Header is see-through at the very top and gains a dark background once the page scrolls.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);   // React skips the re-render when unchanged
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [registerSuccess, setRegisterSuccess] = useState(false);

  /* ---- content from the admin panel ---- */
  const [contentRev, setContentRev] = useState(0);   // bumped after admin event edits are applied, to re-render (memoised sections get it as a prop)
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  // the arena's announcement board shows the same list
  useEffect(() => {
    boardFeed.items = announcements.map((a) => ({
      message: a.message,
      date: new Date(a.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase()
    }));
    boardFeed.redraw?.();
  }, [announcements]);
  useEffect(() => {
    recordVisit();
    if (BACKEND_ENABLED) return;   // the shared copies are loaded below
    const overrides = listOverrides();
    if (Object.keys(overrides).length) { applyOverrides(overrides); setContentRev((r) => r + 1); }
    setAnnouncements(listAnnouncements().filter((a) => a.active));
  }, []);

  /* ---- Google sign-in and shared data (only when the Supabase backend is configured) ---- */
  // Starts once the entry screen is gone, so the backend never competes with the first load.
  const backendOn = BACKEND_ENABLED && gate === 'gone';
  useEffect(() => { if (gate === 'gone') markEntered(); }, [gate]);   // past ENTER: later loads get the short cover
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(!BACKEND_ENABLED);
  useEffect(() => {
    if (!backendOn) return;
    return watchUser((u) => {
      setAuthUser(u);
      if (!u) { setProfile(null); clearLocalSession(); setAuthReady(true); return; }
      setProfile((cur) => (cur && cur.email === u.email ? cur : null));   // never show another account's profile
      // A failed lookup (bad signal) keeps what is on screen; only a real "no profile yet" or sign-out clears it.
      fetchMyProfile(u.uid).then((p) => { cacheProfile(p); setProfile(p); }, () => {}).finally(() => setAuthReady(true));
    });
  }, [backendOn]);
  useEffect(() => {
    if (!backendOn) return;
    remoteOverrides().then((o) => { if (Object.keys(o).length) { applyOverrides(o); setContentRev((r) => r + 1); } }, () => {});
    remoteAnnouncements().then((a) => setAnnouncements(a.filter((x) => x.active)), () => {});
  }, [backendOn]);

  const [formData, setFormData] = useState({
    pass: 'hackathon' as PassId,
    day: 0,
    events: [] as string[],   // booked up front on the One-Day and Two-Day passes
    teamSize: 3,
    teamName: '',
    // Members 2–4 of a hackathon team (3 or 4 in all), added by Optimus ID + name. The leader is the signed-in user.
    members: [{ id: '', name: '' }, { id: '', name: '' }, { id: '', name: '' }]
  });
  const teamMembers = formData.members.slice(0, formData.teamSize - 1);
  // Live check for each teammate row (ID format, exists, name matches, no repeats).
  // With the backend connected the server does the check (it alone knows who exists and who is already in a
  // team, and it never reveals anyone's details); without it, the browser-only demo check is used.
  const [remoteChecks, setRemoteChecks] = useState<(MemberCheck | null)[]>([]);
  const memberKey = JSON.stringify(teamMembers);
  const teamPassId = passById(formData.pass).team ? formData.pass : null;
  useEffect(() => {
    if (!BACKEND_ENABLED || !profile || !teamPassId || !isRegisterOpen) return;
    const rows = teamMembers.map((m) => ({ id: m.id.trim().toUpperCase(), name: normalizeName(m.name) }));
    const filled = rows.map((r, i) => (r.id || r.name ? i : -1)).filter((i) => i >= 0);
    if (!filled.length) { setRemoteChecks([]); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkTeamMembers(teamPassId, filled.map((i) => rows[i])).then(
        (res) => {
          if (cancelled) return;
          const out: (MemberCheck | null)[] = rows.map(() => null);
          filled.forEach((rowIndex, k) => { out[rowIndex] = res[k]; });
          setRemoteChecks(out);
        },
        () => { if (!cancelled) setRemoteChecks([]); }
      );
    }, 600);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [memberKey, teamPassId, profile?.id, isRegisterOpen]);   // eslint-disable-line react-hooks/exhaustive-deps
  const memberChecks: (MemberCheck | null)[] = teamMembers.map((m, i) => {
    if (!m.id.trim() && !m.name.trim()) return null;
    if (BACKEND_ENABLED) return remoteChecks[i] ?? null;
    const others = [profile?.id ?? '', ...teamMembers.slice(0, i).map((o) => o.id.trim())];
    return checkMember(m.id.trim(), m.name, others);
  });
  const pass = passById(formData.pass);
  const pt = THEME[pass.theme];
  const passQty = pass.team ? formData.teamSize : 1;
  const passTotal = pass.price * passQty;
  const passValid = pass.pickDay ? `${FEST_DAYS[formData.day]} ONLY` : pass.valid;

  const active = heroByKey(activeHero);
  // closed from the admin panel (site switches); an admin in this tab can still register people
  const regClosed = !siteStatus.registrationsOpen && !siteStatus.staff;
  // Theme of the register popup's frame: the leader page's colours on the "get your ID first" screen.
  // Content waits for the armour to lock in on a first visit; otherwise it just eases in.
  const introPlaying = !!intro && !!active && intro.key === active.key;
  // While a leader's transformation sequence plays, the page stays put (no scrolling ahead) and the event details
  // below wait; they come in once the leader is assembled.
  useEffect(() => {
    if (!introPlaying) return;
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    lockUserScroll('intro', true);
    return () => lockUserScroll('intro', false);
  }, [introPlaying]);
  const introDelay = (extra: number) => `${(introPlaying ? 3.6 : 0.05) + extra}s`;
  const t = THEME[active ? active.theme : 'amber'];

  /* ---- which home section is on screen (drives the phone bar's lit tab) ---- */
  const [navSection, setNavSection] = useState<'home' | 'leaders' | 'passes' | 'contact'>('home');
  const navLockUntil = useRef(0);   // after a tap, the tapped tab stays lit while the page glides there
  const markNav = useCallback((s: 'home' | 'leaders' | 'passes' | 'contact') => {
    navLockUntil.current = performance.now() + 1600;
    setNavSection(s);
  }, []);
  useEffect(() => {
    if (activeHero || subPage || gate !== 'gone') return;
    // Two rect reads and a no-op setState when nothing changed, so it is cheap to run on every scroll event.
    const update = () => {
      if (performance.now() < navLockUntil.current) return;
      if (page2.hidden || page2.restHidden) { setNavSection('home'); return; }
      const mid = window.innerHeight * 0.5;
      const rect = (id: string) => document.getElementById(id)?.getBoundingClientRect();
      const ps = rect('passes'), rs = rect('roster'), cs = rect('contact');
      // the passes / contact while they fill the middle of the screen; elsewhere past the passes it is the home page
      setNavSection(cs && cs.top <= mid && cs.bottom > mid ? 'contact'
        : ps && ps.top <= mid && ps.bottom > mid ? 'passes' : ps && ps.bottom <= mid ? 'home' : rs && rs.top <= mid ? 'leaders' : 'home');
    };
    // at most once per frame (a transition scrolls every frame; several scroll events would each force a layout)
    let navRaf = 0;
    const onScroll = () => { if (!navRaf) navRaf = requestAnimationFrame(() => { navRaf = 0; update(); }); };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', update);
    // Re-check just after a tap's lock ends, since the glide's last scroll event may fall inside it.
    const settle = window.setInterval(update, 700);
    update();
    return () => {
      cancelAnimationFrame(navRaf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', update);
      clearInterval(settle);
    };
  }, [activeHero, subPage, gate]);

  /* ---- navigation ---- */
  const goHero = useCallback((key: string) => {
    stopSwitch();
    if (!visitedRef.current.has(key)) {
      visitedRef.current.add(key);
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) audioFX.playTransform();
      setIntro({ key, id: Date.now() });
    }
    setActiveHero(key);
    // its own history entry (#megatron …): Back returns to wherever the visitor came from
    if (window.location.hash !== `#${key}`) history.pushState(null, '', `#${key}`);
    setSubPage(null);
    setMobileMenuOpen(false);
    // instantly: the page's content changes anyway, and a smooth scroll still running would drag a quick next
    // jump (PASSES, LEADERS …) away from where it landed
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);
  const goHome = useCallback(() => {
    markNav('home');
    setActiveHero(null);
    leaveSubPage();
    setMobileMenuOpen(false);
    setHomePhase('hero');
    heroSince.current = performance.now();
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);
  // EXPLORE (button or scrolling down on the hero): every time, a timed transition (hero lifts away,
  // arena dims, the headline assembles). Only reduced-motion users jump straight there.
  const explore = useCallback(() => {
    if (homePhaseRef.current !== 'hero') return;   // never while a switch is already running
    const reduce = !exploreGlides();
    if (reduce) {
      snapTop.current = true;
      setHomePhase('explored');
      return;
    }
    tfDrive.on = true;
    setHomePhase('opening');
  }, []);
  // Anything that needs a section past the hero switches to the explored page first (no animation).
  // A tap during a running switch (EXPLORE or its reverse) ends that switch at once on the explored page, so the
  // switch's own scrolling cannot carry on and pull the page away from where the tap is going.
  const toExplored = useCallback(() => {
    snapTop.current = false;
    setHomePhase((ph) => (ph === 'hero' || ph === 'opening' || ph === 'closing' ? 'explored' : ph));
  }, []);
  const stopSwitch = useCallback(() => {
    const ph = homePhaseRef.current;
    if (ph === 'opening' || ph === 'closing') { snapTop.current = false; setHomePhase('explored'); }
  }, []);
  // A header jump runs right after the render that brings its section on screen, before the browser paints,
  // so the page in between (the techno-fest page, a leader page) never flashes up first.
  const pendingJump = useRef<(() => void) | null>(null);
  const [, setJumpTick] = useState(0);
  const queueJump = useCallback((fn: () => void) => {
    pendingJump.current = fn;
    setJumpTick((n) => n + 1);
  }, []);
  useLayoutEffect(() => {
    if (!pendingJump.current) return;
    const fn = pendingJump.current;
    pendingJump.current = null;
    fn();
  });
  const goSubPage = useCallback((page: 'certificate' | 'mypass' | 'food') => {
    stopSwitch();
    setActiveHero(null);
    setMobileMenuOpen(false);
    setIsRegisterOpen(false);
    if (window.location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
    setSubPage(page);
    window.scrollTo({ top: 0 });
  }, []);
  const goCertificate = useCallback(() => goSubPage('certificate'), [goSubPage]);
  const goMyPass = useCallback(() => goSubPage('mypass'), [goSubPage]);
  const goFood = useCallback(() => goSubPage('food'), [goSubPage]);
  // The passes section lives on the home page, so leave any hero page first.
  const goPasses = useCallback(() => {
    markNav('passes');
    setActiveHero(null);
    leaveSubPage();
    setMobileMenuOpen(false);
    toExplored();
    queueJump(() => jumpTo(document.getElementById('passes')));
  }, [toExplored, queueJump]);

  // Contact sits on the home page (techno-fest part), so leave any hero / sub page first.
  const goContact = useCallback(() => {
    markNav('contact');
    setActiveHero(null);
    leaveSubPage();
    setMobileMenuOpen(false);
    toExplored();
    queueJump(() => jumpTo(document.getElementById('contact')));
  }, [toExplored, queueJump]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Leaders list sits on the home page too, so leave any hero page first (phone action bar).
  const goRoster = useCallback(() => {
    markNav('leaders');
    setActiveHero(null);
    leaveSubPage();
    setMobileMenuOpen(false);
    toExplored();
    queueJump(() => jumpTo(document.getElementById('roster')));
  }, [toExplored, queueJump]);

  // EXPLORE transition (1 s, time-based so it runs at full frame rate): the page glides
  // from the hero to the techno-fest section while the hero lifts away, the arena dims and the
  // headline assembles. Scrolling input is held until it lands; then the hero page is dropped and the
  // view is kept exactly where it ended.
  useEffect(() => {
    if (homePhase !== 'opening') return;
    const tf = document.querySelector<HTMLElement>('.tf-sec');
    if (!tf) { tfDrive.on = false; setHomePhase('explored'); return; }
    const target = tf.getBoundingClientRect().top + window.scrollY;   // lands exactly where the explored page has it
    // 1 s: the section moves at once and settles softly (ease-out); the headline's words fly in from left
    // and right once the section is mostly in view (about 0.2 s – 0.7 s), then the fact boxes follow.
    const D = touchSmall() ? 800 : 1000;   // phones: a little shorter
    const ease = (x: number) => 1 - Math.pow(1 - x, 3);
    // the scroll that started EXPLORE counts as input too: its momentum may still be coming
    let lastInput = performance.now();
    const block = (e: Event) => { lastInput = performance.now(); if (e.cancelable) e.preventDefault(); };
    window.addEventListener('wheel', block, { passive: false });
    window.addEventListener('touchmove', block, { passive: false });
    lockUserScroll('switch', true);   // a touchpad swipe can't be cancelled event by event: lock scrolling itself
    let raf = 0;
    let t0 = 0;
    const step = (now: number) => {
      if (!t0) t0 = now;
      const k = Math.min(1, (now - t0) / D);
      const e = ease(k);
      window.scrollTo({ top: target * e, behavior: 'instant' as ScrollBehavior });
      tf.style.setProperty('--p', Math.min(1, Math.max(0, (k - 0.18) / 0.8)).toFixed(3));
      pageVar('--hero-out', Math.min(1, e * 1.4).toFixed(3));
      // Half-dimmed while the section rises (no black moment), then the last 30% settles the arena into the
      // section's dark steel so the explored page's solid backdrop takes over without a pop.
      pageVar('--scene-dim', (k < 0.7 ? e * 0.55 : 0.55 + ((k - 0.7) / 0.3) * 0.45).toFixed(3));
      if (k < 1) { raf = requestAnimationFrame(step); return; }
      tfDrive.on = false;
      sceneGate.glide = false;
      snapTop.current = true;
      // A hard scroll is still sending momentum: keep the techno-fest page at its top until it dies down.
      holdScrollMomentum(lastInput);
      lockUserScroll('switch', false);
      setHomePhase('explored');
    };
    // The arena is covered by the rising section anyway, so the 3D holds its frame for this second and all
    // the frame time goes to the page moving.
    sceneGate.glide = true;
    // The techno-fest page was skipped while the hero was up; its first frame draws the whole full-screen section,
    // which on a big monitor (twice a laptop's pixels) took long enough to make the start of the glide jump. So
    // that frame is drawn first, with nothing moving yet, and the glide's clock starts on the frame after it.
    raf = requestAnimationFrame(() => { raf = requestAnimationFrame(step); });
    return () => {
      cancelAnimationFrame(raf);
      tfDrive.on = false;
      sceneGate.glide = false;
      lockUserScroll('switch', false);
      window.removeEventListener('wheel', block);
      window.removeEventListener('touchmove', block);
    };
  }, [homePhase]);
  // On the hero page a deliberate scroll down opens the site too (most visitors try to scroll before
  // they spot a button): wheel / touchpad past a small threshold, a swipe up, or ↓ / PageDown / Space.
  // On a phone whose hero is taller than the screen, it waits until the hero has been scrolled through.
  const exploreRef = useRef(explore);
  exploreRef.current = explore;
  const modalOpenRef = useRef(false);
  modalOpenRef.current = isRegisterOpen || mobileMenuOpen;
  useEffect(() => {
    if (homePhase !== 'hero' || activeHero || subPage || gate !== 'gone') return;
    const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
    // Ignore the first moment after HOME: a touchpad's leftover momentum from scrolling down the site would
    // otherwise land on the hero and start EXPLORE straight away.
    // Also quiet for the first moment after this page comes up at all (just after ENTER): a Space held to enter, or
    // wheel / touchpad momentum from the entry screen, must not carry straight on into EXPLORE.
    const armedAt = performance.now();
    const go = () => { if (!modalOpenRef.current && performance.now() - Math.max(heroSince.current, armedAt) > 900) exploreRef.current(); };
    let acc = 0, accTimer = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY <= 0 || !atBottom()) { acc = 0; return; }
      acc += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      clearTimeout(accTimer);
      accTimer = window.setTimeout(() => { acc = 0; }, 350);
      if (acc > 60) { acc = 0; go(); }
    };
    let startY: number | null = null;
    const onTouchStart = (e: TouchEvent) => { startY = e.touches[0]?.clientY ?? null; };
    const onTouchMove = (e: TouchEvent) => {
      if (startY === null || !atBottom()) return;
      if (startY - (e.touches[0]?.clientY ?? startY) > 60) { startY = null; go(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, button, a, [contenteditable]') && e.key === ' ') return;
      if (e.repeat) return;   // a key held down (auto-repeat) is not a deliberate "scroll on"
      if (['ArrowDown', 'PageDown', ' ', 'End'].includes(e.key) && atBottom()) { e.preventDefault(); go(); }
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(accTimer);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKey);
    };
  }, [homePhase, activeHero, subPage, gate]);

  // The way back: at the very top of the explored page, a deliberate scroll up (wheel / touchpad past a
  // small threshold, a swipe down, or ↑ / PageUp / Home) returns to the hero page. A short grace period
  // after arriving keeps leftover momentum from bouncing straight back.
  const goHomeRef = useRef(goHome);
  goHomeRef.current = goHome;
  const exploredSince = useRef(0);
  useEffect(() => {
    if (homePhase !== 'explored' || activeHero || subPage) return;
    exploredSince.current = performance.now();
    const atTop = () => window.scrollY <= 2;
    const back = () => {
      if (modalOpenRef.current || sceneGate.gliding || performance.now() - exploredSince.current < 900) return;
      // The reverse of EXPLORE (see the 'closing' effect); phones / tablets and reduced motion switch at once.
      if (!backGlides()) { goHomeRef.current(); return; }
      tfDrive.on = true;
      setHomePhase('closing');
    };
    let acc = 0, accTimer = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY >= 0 || !atTop()) { acc = 0; return; }
      acc -= e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      clearTimeout(accTimer);
      accTimer = window.setTimeout(() => { acc = 0; }, 350);
      if (acc > 60) { acc = 0; back(); }
    };
    let startY: number | null = null;
    const onTouchStart = (e: TouchEvent) => { startY = atTop() ? e.touches[0]?.clientY ?? null : null; };
    const onTouchMove = (e: TouchEvent) => {
      if (startY === null || !atTop()) return;
      if ((e.touches[0]?.clientY ?? startY) - startY > 45) { startY = null; back(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (['ArrowUp', 'PageUp', 'Home'].includes(e.key) && atTop()) back();
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(accTimer);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKey);
    };
  }, [homePhase, activeHero, subPage]);

  // Reverse of EXPLORE (scrolling up at the top of the techno-fest page), ~0.9 s and time-based: the hero
  // layout comes back above the section, the view starts exactly where it was, and the page glides up while
  // the headline's words fly back out, the arena brightens again and the hero settles in.
  useLayoutEffect(() => {
    if (homePhase !== 'closing') return;
    const tf = document.querySelector<HTMLElement>('.tf-sec');
    if (!tf) return;
    tf.style.setProperty('--p', '1');
    pageVar('--hero-out', '1');
    pageVar('--scene-dim', '1');
    sceneGate.scroll = false;
    window.scrollTo({ top: tf.getBoundingClientRect().top + window.scrollY, behavior: 'instant' as ScrollBehavior });
  }, [homePhase]);
  useEffect(() => {
    if (homePhase !== 'closing') return;
    const tf = document.querySelector<HTMLElement>('.tf-sec');
    if (!tf) { tfDrive.on = false; setHomePhase('hero'); return; }
    const start = window.scrollY;
    const D = 900;
    const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    let lastInput = performance.now();
    const block = (e: Event) => { lastInput = performance.now(); if (e.cancelable) e.preventDefault(); };
    window.addEventListener('wheel', block, { passive: false });
    window.addEventListener('touchmove', block, { passive: false });
    lockUserScroll('switch', true);
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / D);
      const e = ease(k);
      window.scrollTo({ top: start * (1 - e), behavior: 'instant' as ScrollBehavior });
      // The 3D holds its frame for the whole glide, like EXPLORE, and resumes the moment it lands (the hero page's
      // layout effect). Resuming it part-way meant a full 3D frame with bloom on top of the moving page every frame,
      // which is what made this direction judder on high-resolution screens.
      sceneGate.glide = true;
      tf.style.setProperty('--p', Math.max(0, 1 - k / 0.55).toFixed(3));
      pageVar('--hero-out', (1 - e).toFixed(3));
      pageVar('--scene-dim', (1 - e).toFixed(3));
      if (k < 1) { raf = requestAnimationFrame(step); return; }
      // (tfDrive stays on until the hero page is in: otherwise the section's own scroll handler could
      // re-apply its explored-page fade for a frame — the hero page's layout effect switches it off)
      heroSince.current = performance.now();
      holdScrollMomentum(lastInput);
      lockUserScroll('switch', false);
      setHomePhase('hero');
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      tfDrive.on = false;
      sceneGate.glide = false;
      lockUserScroll('switch', false);
      window.removeEventListener('wheel', block);
      window.removeEventListener('touchmove', block);
    };
  }, [homePhase]);

  // The explored layout drops the hero, so the techno-fest section moves to the top of the page:
  // jump there before the browser paints, so the view does not move.
  // Back on the hero page: no fade or dimming may be left over from a switch (even an interrupted one).
  useLayoutEffect(() => {
    if (homePhase !== 'hero') return;
    tfDrive.on = false;
    sceneGate.glide = false;
    sceneGate.scroll = false;   // the explored page idles the 3D while it covers the screen; the hero needs it
    pageVar('--hero-out', '0');
    pageVar('--scene-dim', '0');
  }, [homePhase]);
  useLayoutEffect(() => {
    if (homePhase === 'explored' && snapTop.current) {
      snapTop.current = false;
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [homePhase]);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    audioFX.setMuted(!next);
    if (next) audioFX.start();
  };

  // The ENTER click is the user gesture browsers require before audio can play.
  // Sequence (~2.3s): the insignia grows broad, dissolves into an OPTIMUS '27 title,
  // then the backdrop opens onto the arena. A ref guards against double activation.
  const enteringRef = useRef(false);
  const enterSite = useCallback(() => {
    if (enteringRef.current) return;
    enteringRef.current = true;
    setMount3D(true);   // tapped before the scene was built: start it now, under the ENTER hold
    audioFX.setMuted(false);
    setSoundEnabled(true);
    audioFX.start();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setEntered(true);
      setGate('gone');
      return;
    }
    // Sequence: the big OPTIMUS '27 appears and HOLDS on the dark backdrop for ~1s, then
    // flies down and lands exactly on the home hero title (FLIP) as the backdrop opens.
    const HOLD = 200, APPEAR = 300, FLY = 900;   // a short beat, not a pause that reads as a freeze
    setGate('leaving');
    const hero = heroTitleRef.current, burst = burstRef.current;
    // Weak devices skip the title's flight: the home renders while the entry screen simply fades, so the
    // render work never lands in the middle of a moving animation (which is what read as lag).
    const weak = document.documentElement.classList.contains('tier-low');
    if (!hero || !burst || weak) { setEntered(true); setTimeout(() => setGate('gone'), 400); return; }
    // Measure the landing target now (the home hero title is already in the DOM behind the gate).
    burst.style.transition = 'none';
    burst.style.transform = 'none';
    burst.style.opacity = '0';
    void burst.offsetWidth;
    const h = hero.getBoundingClientRect(), b = burst.getBoundingClientRect();
    const scale = h.height / b.height;
    const dx = (h.left + h.width / 2) - (b.left + b.width / 2);
    const dy = (h.top + h.height / 2) - (b.top + b.height / 2);
    // appear (slight settle) and stand — timers (not rAF) so it runs even in a background tab
    burst.style.transform = 'scale(1.12)';
    void burst.offsetWidth;
    setTimeout(() => {
      burst.style.transition = `transform ${APPEAR}ms cubic-bezier(.2,.8,.2,1), opacity ${APPEAR}ms ease`;
      burst.style.transform = 'scale(1)';
      burst.style.opacity = '1';
    }, 30);
    // after the hold, reveal the home and fly the title to the hero slot
    setTimeout(() => {
      setEntered(true);
      setTimeout(() => {
        burst.style.transition = `transform ${FLY}ms cubic-bezier(.3,.72,.2,1), opacity ${FLY * 0.4}ms ease ${FLY * 0.6}ms`;
        burst.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
        burst.style.opacity = '0';
      }, 40);
    }, APPEAR + HOLD);
    setTimeout(() => setGate('gone'), APPEAR + HOLD + FLY + 60);
  }, []);
  // Enter / Space anywhere on the entry screen also enters (the button handles its own keys).
  useEffect(() => {
    if (gate !== 'show' || !introDone) return;   // not while the intro is still playing
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      enterSite();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gate, enterSite, introDone]);

  const openRegister = (passId?: PassId) => {
    if (passId) setFormData((f) => ({ ...f, pass: passId }));
    setRegisterSuccess(false);
    setIsRegisterOpen(true);
  };

  const submittingRef = useRef(false);
  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if ((pass.id === 'oneday' || pass.id === 'twoday') && !formData.events.length) {
      window.alert('Pick the events you will attend. They must be booked before the fest.');
      return;
    }
    if (BACKEND_ENABLED) {
      // The server re-checks every teammate, the team size, the event limits, the one-team-per-person rule and works out the price.
      if (submittingRef.current) return;
      submittingRef.current = true;
      submitRegistration({
        pass: pass.id,
        day: pass.pickDay ? formData.day : null,
        teamName: pass.team ? formData.teamName.trim() : null,
        members: pass.team ? teamMembers.map((m) => ({ id: m.id.trim().toUpperCase(), name: normalizeName(m.name) })) : [],
        events: pass.id === 'oneday' || pass.id === 'twoday' ? formData.events : []
      }).then(
        () => setRegisterSuccess(true),
        (err) => window.alert(backendError(err))
      ).finally(() => { submittingRef.current = false; });
      return;
    }
    if (pass.team) {
      const bad = memberChecks.findIndex((c) => c !== 'ok');
      if (bad !== -1) {
        const why: Record<MemberCheck, string> = {
          'ok': '',
          'bad-format': 'enter a valid Optimus ID (e.g. OPT27-4821)',
          'not-found': 'no participant has this Optimus ID yet — they must get their own ID first',
          'name-mismatch': 'the name does not match this Optimus ID (use capital letters, exactly as registered)',
          'duplicate': 'this Optimus ID is already in the team',
          'busy': 'this person is already in another team for the hackathon'
        };
        window.alert(`Member ${bad + 2}: ${memberChecks[bad] ? why[memberChecks[bad]!] : 'enter their Optimus ID and name'}.`);
        return;
      }
    }
    addRegistration({
      pass: pass.id,
      day: pass.pickDay ? formData.day : null,
      team_name: pass.team ? formData.teamName.trim() : null,
      leader_name: `${profile.name} (${profile.id})`,
      members: pass.team ? teamMembers.map((m) => `${normalizeName(m.name)} (${m.id.trim()})`) : [],
      email: profile.email,
      phone: profile.phone,
      college: profile.college,
      amount: passTotal
    });
    setRegisterSuccess(true);
  };

  /* ---- modal escape / scroll lock ---- */
  const anyModal = isRegisterOpen;
  useEffect(() => {
    if (!anyModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsRegisterOpen(false);
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [anyModal]);

  // Allspark roster order and sides: boards alternate right / left, each leader's picture in the open half.
  const STAGE_ORDER: { key: string; card: 'left' | 'right' }[] = [
    { key: 'bumblebee', card: 'right' },
    { key: 'megatron', card: 'left' },
    { key: 'shockwave', card: 'right' },
    { key: 'ratchet', card: 'left' }
  ];
  // The leaders' robots stand in the 3D scene only on the main page; the roster shows them as images.
  const stageRef = useRef<StageState>({ key: null, u: 0, introId: 0, introKey: '', fromU: 0, standU: 0, enterU: 0, leaveKey: '', leaveU: 0, settled: false, snapHide: false, rows: {} });
  const [deckPass, setDeckPass] = useState<number | null>(null);   // pass raised out of the deck (hover / focus); null = deck at rest

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-amber-400 selection:text-black relative overflow-x-clip">

      {/* Themed targeting-reticle cursor (recolors with the active faction) */}
      <style dangerouslySetInnerHTML={{ __html: buildCursorCss(CURSOR_HEX[active ? active.theme : 'amber']) }} />

      {/* 3D leaders background */}
      <style dangerouslySetInnerHTML={{ __html: MOTION_CSS }} />
      {mount3D && <ThreeHeroBackground activeHero={activeHero} onSelectHero={goHero} intro={intro} paused={!entered} onReady={() => setSceneReady(true)} stage={stageRef} />}
      {/* Dims the 3D arena while the techno-fest section takes over (home page only; see .scene-dim) */}
      {!active && !subPage && <div className="scene-dim fixed inset-0 z-0 pointer-events-none" aria-hidden="true" />}

      {/* Transformation HUD — only on the first visit to each hero */}
      {intro && active && intro.key === active.key && (
        <>
          <div
            key={'flash' + intro.id}
            className="fixed inset-0 z-30 pointer-events-none hud-flash"
            style={{ background: `radial-gradient(circle at 50% 58%, ${CURSOR_HEX[active.theme]}66, transparent 62%)` }}
          />
          {/* Transformation console: a chamfered armour plate in the leader's colour, a segmented energon bar
              charging up and the three stages lighting up in turn (timed to the drive-in and transformation) */}
          <div key={'hud' + intro.id} className="fixed left-1/2 -translate-x-1/2 bottom-8 z-40 pointer-events-none w-[min(92vw,540px)]">
            <div className="hud-in hud-plate px-5 sm:px-6 pt-4 pb-4" style={{ ['--c' as string]: CURSOR_HEX[active.theme] }}>
              <div className="flex items-center gap-3">
                <span className="pass-hatch hud-hatch" style={{ ['--c' as string]: CURSOR_HEX[active.theme] }} aria-hidden="true" />
                <span className="hud-label">Transformation sequence</span>
                <span className="hud-live ml-auto">LIVE</span>
              </div>
              <div className="hud-name mt-2">
                <span style={{ color: CURSOR_HEX[active.theme] }}>{active.name}</span> <span className="text-slate-100">ONLINE</span>
              </div>
              <div className="hud-track mt-3"><div className="hud-fill hud-bar" /></div>
              <div className="mt-2.5 flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] whitespace-nowrap overflow-hidden">
                <span className="hud-step" style={{ animationDelay: '.2s' }}>VEHICLE INBOUND</span>
                <span className="hud-chev">›</span>
                <span className="hud-step" style={{ animationDelay: '1.7s' }}>TRANSFORMING</span>
                <span className="hud-chev">›</span>
                <span className="hud-step hud-step-last" style={{ animationDelay: '3.2s' }}>SYSTEMS ONLINE</span>
              </div>
            </div>
          </div>
        </>
      )}


      {/* Entry screen — midnight stage with the Autobot insignia, OPTIMUS '27 and ENTER.
          The ENTER click is also the gesture that unlocks audio. */}
      {!coverGone && (
        <div className={`site-cover ${coverUp ? '' : 'is-off'}`} aria-hidden="true">
          <img src={BASE + 'assets/logo-hd.webp'} alt="" className="w-16 h-16 object-contain opacity-90" />
          <span className="site-cover-bar"><i /></span>
        </div>
      )}
      {gate !== 'gone' && (
        <div
          className={`fixed inset-0 z-[70] overflow-hidden ${gate === 'leaving' ? 'gate-leave' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label="OPTIMUS '27 — enter the site"
        >
          {/* backdrop layers (fade out on ENTER to reveal the arena) */}
          <div className="gate-stage absolute inset-0 gate-bg">
            <div className="gate-beam" style={{ left: '4%', ['--r0' as string]: '-18deg', ['--r1' as string]: '-8deg' } as React.CSSProperties} />
            <div className="gate-beam" style={{ right: '4%', ['--r0' as string]: '18deg', ['--r1' as string]: '8deg' } as React.CSSProperties} />
            <div className="gate-grid" />
            {GATE_MOTES.map((m, i) => (
              <span
                key={i}
                className="gate-mote"
                style={{
                  left: `${m.left}%`, width: m.size, height: m.size,
                  background: m.color,
                  boxShadow: `0 0 ${m.size * 3}px ${m.color}`,
                  animationDuration: `${m.dur}s`, animationDelay: `${m.delay}s`
                }}
              />
            ))}
            <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(0,0,0,.75) 100%)' }} />
          </div>

          {/* OPTIMUS '27 that zooms in and settles into the home hero's place on ENTER */}
          <div className="gate-title-burst absolute inset-0 flex items-center justify-center pointer-events-none px-4" aria-hidden="true">
            <div ref={burstRef} className="opt-word font-black uppercase leading-none tracking-tight text-center whitespace-nowrap" style={{ fontSize: 'clamp(2.2rem, min(11vw, 15vh), 10.5rem)', opacity: 0 }}>
              <span className="metal-text">OPTIMUS</span> <span className="yr-text">'27</span>
            </div>
          </div>

          <div
            className={`gate-content relative h-full flex flex-col items-center justify-center text-center px-5 ${gateReady && introDone ? '' : 'gate-hold'}`}
            style={{ gap: 'clamp(12px, 2.8vh, 28px)' }}
          >
            <h1
              className="gate-rise gate-fade font-black uppercase leading-[0.9] tracking-tight whitespace-nowrap"
              style={{ fontSize: 'clamp(2rem, min(9vw, 12vh), 8rem)', animationDelay: '.1s' }}
            >
              <span className="metal-text">OPTIMUS</span> <span className="yr-text">'27</span>
            </h1>

            <div className="gate-rise gate-fade flex flex-col items-center gap-3" style={{ animationDelay: '.28s' }}>
              <div className="h-px w-[min(72vw,440px)] bg-gradient-to-r from-transparent via-amber-300/80 to-transparent" />
              <p className="font-bold uppercase tracking-[0.16em] text-slate-200 text-[clamp(0.78rem,1.7vw,1rem)] leading-relaxed">
                <span className="block">KPR Institute of Engineering and Technology</span>
                <span className="block mt-1 text-amber-300 whitespace-nowrap">Feb 5–6, 2027</span>
              </p>
            </div>

            {/* ENTER: the Autobot insignia. On click it flies to the screen centre, zooms
                up huge and vanishes into the site (offsets measured at click time). */}
            <div className="emblem-in mt-[clamp(8px,2vh,20px)]" style={{ animationDelay: '.1s' }}>
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  e.currentTarget.style.setProperty('--dx', `${window.innerWidth / 2 - (r.left + r.width / 2)}px`);
                  e.currentTarget.style.setProperty('--dy', `${window.innerHeight / 2 - (r.top + r.height / 2)}px`);
                  enterSite();
                }}
                aria-label="Enter OPTIMUS '27"
                className="gate-emblem relative block aspect-square cursor-pointer"
                style={{ width: 'clamp(130px, 27vh, 240px)' }}
              >
                <span className="gate-halo absolute -inset-[30%] rounded-full" />
                <span className="gate-ring absolute -inset-[13%] rounded-full border border-dashed border-sky-300/25" />
                <span className="gate-ring-rev absolute -inset-[6%] rounded-full border border-slate-300/15" />
                <img
                  src={BASE + 'assets/logo-hd.webp'}
                  alt=""
                  width={240}
                  height={240}
                  decoding="sync"
                  {...({ fetchpriority: 'high' } as Record<string, string>)}
                  draggable={false}
                  className="gate-logo relative w-full h-full object-contain"
                />
                <span className="gate-sheen absolute inset-0 pointer-events-none" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cinematic vignette + film grain */}
      <div
        className="fixed inset-0 pointer-events-none z-10"
        style={{ background: 'radial-gradient(ellipse at 50% 42%, transparent 52%, rgba(2,4,10,0.72) 100%)' }}
      />
      <div
        className="fixed inset-0 pointer-events-none z-10 opacity-[0.035]"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")"
        }}
      />

      {/* the gold progress line: on the techno-fest page only (not on leader pages, My Pass, Food & Stay, Certificate) */}
      <SiteScrollbar hold={!!active || !!subPage || homePhase !== 'explored'} />

      {/* ===================== HEADER ===================== */}
      {/* phone menu open: a see-through layer behind the header catches a tap outside the menu and closes it */}
      {mobileMenuOpen && <div className="fixed inset-0 z-40 xl:hidden" onClick={() => setMobileMenuOpen(false)} aria-hidden="true" />}
      <header className={`site-header fixed top-0 left-0 right-0 z-50 ${mobileMenuOpen || (!activeHero && !subPage ? homePhase === 'explored' && scrolled : scrolled) ? 'hdr-solid' : ''} ${entered ? 'fade-in' : ''}`}>
        <div className="relative px-5 sm:px-10 lg:px-6 2xl:px-10 h-20 flex items-center justify-between gap-3">

          <button onClick={goHome} className="flex items-center gap-3 text-left">
            <div className="relative w-10 h-10 flex items-center justify-center">
              <img
                src={BASE + 'assets/logo-hd.webp'}
                alt="OPTIMUS '27"
                width={28}
                height={28}
                decoding="async"
                onError={(e) => {
                  const img = e.currentTarget as HTMLImageElement;
                  img.style.display = 'none';
                  const fb = img.nextElementSibling as HTMLElement | null;
                  if (fb) fb.style.display = 'block';
                }}
                onLoad={(e) => {
                  const img = e.currentTarget as HTMLImageElement;
                  if (img.naturalWidth === 0) {
                    img.style.display = 'none';
                    const fb = img.nextElementSibling as HTMLElement | null;
                    if (fb) fb.style.display = 'block';
                  }
                }}
                className="w-9 h-9 object-contain"
              />
              <Zap className={`w-6 h-6 ${t.text}`} style={{ display: 'none' }} />
            </div>
            <div className="flex items-center gap-3">
              {/* Tall condensed wordmark with a solid theme-colour tag, like a title card. */}
              <span
                className="font-black uppercase text-slate-100 leading-none text-2xl sm:text-[1.9rem]"
                style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', letterSpacing: '0.14em' }}
              >
                OPTIMUS
              </span>
              <span
                className={`font-black uppercase leading-none text-2xl sm:text-[1.9rem] ${active ? t.text : 'yr-text'}`}
                style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', letterSpacing: '0.14em' }}
              >
                '27
              </span>
            </div>
          </button>

          <nav className="nav-type hidden xl:flex absolute left-1/2 -translate-x-1/2 items-center whitespace-nowrap ml-[58px] 2xl:ml-[54px] min-[1700px]:ml-1.5 gap-[22px] 2xl:gap-[24px] min-[1700px]:gap-[30px] text-[11px] 2xl:text-[13px] uppercase tracking-[0.08em] 2xl:tracking-[0.12em]">
            <button onClick={goHome} className={`transition-colors hover:text-white ${!activeHero && !subPage && homePhase !== 'explored' ? t.text : 'text-white'}`}>HOME</button>
            {HEROES.map((h) => (
              <button
                key={h.key}
                onClick={() => goHero(h.key)}
                className={`transition-colors hover:text-white ${activeHero === h.key ? THEME[h.theme].text : 'text-white'}`}
              >
                {h.name}
              </button>
            ))}
            <button onClick={goPasses} className={`transition-colors hover:text-white ${!activeHero && !subPage && homePhase === 'explored' && navSection === 'passes' ? t.text : 'text-white'}`}>PASSES</button>
            <button onClick={goFood} className={`transition-colors hover:text-white ${subPage === 'food' ? t.text : 'text-white'}`}>FOOD &amp; STAY</button>
            <button onClick={goContact} className={`transition-colors hover:text-white ${!activeHero && !subPage && homePhase === 'explored' && navSection === 'contact' ? t.text : 'text-white'}`}>CONTACT</button>
            <button onClick={goCertificate} className={`transition-colors hover:text-white ${subPage === 'certificate' ? t.text : 'text-white'}`}>CERTIFICATE</button>
          </nav>

          <div className="hidden sm:flex items-center gap-4">
            <button
              onClick={goMyPass}
              title={profile ? `My pass · ${profile.id}` : 'Get your Optimus ID'}
              className={`tfb tfb-id-get ${t.btn} group hidden md:inline-flex text-xs tracking-widest ${subPage === 'mypass' ? 'is-on' : ''}`}
              style={{ ['--c' as string]: CURSOR_HEX[active ? active.theme : 'amber'] }}
            >
              <span className="tfb-in gap-2 px-3 2xl:px-4 py-2.5">
                <span className="tfb-sweep" aria-hidden="true" />
                <QrCode className="relative w-4 h-4" /> <span className="relative hidden lg:inline">{profile ? <>MY PASS<span className="hidden min-[1700px]:inline"> · {profile.id}</span></> : 'GET OPTIMUS ID'}</span>
                {profile && <span className="relative w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-black/30" aria-label="Signed in" />}
              </span>
            </button>
          </div>

          {/* Phones: the same entry point, next to the menu button. Green dot = signed in. */}
          <button
            onClick={goMyPass}
            aria-label={profile ? `My pass, ${profile.id}` : 'Get your Optimus ID'}
            className={`sm:hidden relative ml-auto mr-2 p-2 border ${subPage === 'mypass' ? t.ring : 'border-slate-700'} bg-slate-950/40 ${t.text}`}
          >
            <QrCode className="w-6 h-6" />
            {profile && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border border-slate-950" />}
          </button>

          <button
            onClick={() => setMobileMenuOpen((o) => !o)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            className={`xl:hidden p-2 border ${t.ring} bg-slate-950/40 text-slate-200`}
          >
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="xl:hidden border-b border-slate-800 bg-slate-950/95 p-4 space-y-1 font-mono text-xs max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain">
            <button onClick={goHome} className="block w-full text-left py-3 text-slate-300 font-bold">HOME</button>
            {HEROES.map((h) => (
              <button key={h.key} onClick={() => goHero(h.key)} className={`block w-full text-left py-3 font-bold ${THEME[h.theme].text}`}>
                {h.name} <span className="text-slate-500">· {h.tagline}</span>
              </button>
            ))}
            <button onClick={goPasses} className="block w-full text-left py-2 text-slate-300 font-bold">PASSES <span className="text-slate-500">· Pricing &amp; access</span></button>
            <button onClick={goFood} className="block w-full text-left py-2 text-slate-300 font-bold">FOOD &amp; STAY <span className="text-slate-500">· Accommodation &amp; meals</span></button>
            <button onClick={goContact} className="block w-full text-left py-2 text-slate-300 font-bold">CONTACT <span className="text-slate-500">· Call the coordinators</span></button>
            <button onClick={goCertificate} className="block w-full text-left py-2 text-slate-300 font-bold">CERTIFICATE <span className="text-slate-500">· Download yours</span></button>
            <button onClick={goMyPass} className="block w-full text-left py-2 text-amber-300 font-bold">MY PASS <span className="text-slate-500">· {profile ? profile.id : 'Get your Optimus ID'}</span></button>
            <button onClick={() => openRegister()} className={`mt-3 w-full px-4 py-2.5 text-xs rounded-lg ${t.btn} font-black`}>REGISTER</button>
          </div>
        )}
      </header>

      {/* ===================== MAIN ===================== */}
      <main className="relative z-10 pt-20">

        {subPage === 'certificate' ? (
          <CertificatePage profile={profile} onMyPass={goMyPass} />
        ) : subPage === 'food' ? (
          <FoodStayPage profile={profile} />
        ) : subPage === 'mypass' ? (
          <MyPassPage profile={profile} onProfile={setProfile} authUser={authUser} authReady={authReady} />
        ) : !active ? (
          /* ======================= HOME ======================= */
          <>
            {/* The hero page. While the techno-fest page is up it stays built but hidden (no size, not painted), so
                going back (scrolling up, HOME) only reveals it instead of rebuilding it in the first frame. */}
            <div className={homePhase === 'explored' ? 'page2-off' : undefined}>
            {/* Hero band — pointer-events pass through to the 3D scene except on controls */}
            {/* Phones: one stacked column. sm+: each block is pinned to the 3D gate ring, whose
                landscape projection is fixed by the camera (48° FOV): top edge ≈ 18.9vh, centre ≈ 46.2vh,
                bottom ≈ 72.9vh. The section starts 5rem down (under the header), hence the "- 5rem". */}
            <section
              className="hero-band relative px-4 pt-3 pb-3 sm:p-0 sm:h-[calc(100svh-5rem)] pointer-events-none"
              style={{ ['--tf' as string]: 'clamp(1.7rem, min(6.25vh, 7.3vw), 5.5rem)' }}
            >
              <div className={`hero-col max-w-5xl mx-auto text-center space-y-3 sm:space-y-0 ${entered ? 'scene-in' : ''}`}>
                {/* Positions follow the agreed layout, in gate-ring radii (R ≈ 27vh) from its centre (46.2vh):
                    KPR −0.61R, dateline −0.32R, title 0, tagline +0.30R; buttons start at 65vh, on the dark floor line where the ring meets the stage. */}
                {/* KPR logo */}
                <div className="sm:absolute sm:inset-x-0 sm:top-[calc(29.7vh-5rem)] sm:-translate-y-1/2">
                  <img
                    src={BASE + 'assets/kpr-hd.png'}
                    alt="KPR Institute of Engineering and Technology"
                    decoding="async"
                    className="kpr-bold mx-auto w-auto object-contain"
                    style={{ height: 'clamp(2.75rem, 8vh, 6rem)' }}
                  />
                </div>

                {/* Dateline: fine gold rules either side of the fest dates */}
                <div className="sm:absolute sm:inset-x-0 sm:top-[calc(37.6vh-5rem)] sm:-translate-y-1/2 flex items-center justify-center gap-3 sm:gap-4">
                  <span className="h-px w-10 sm:w-20 bg-gradient-to-r from-transparent to-amber-400/80" aria-hidden="true" />
                  <span className="font-black text-amber-300 text-[12.5px] sm:text-[15px] tracking-[0.24em] whitespace-nowrap" style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '125%' }}>
                    <span className="text-amber-400/80" aria-hidden="true">◆ </span>FEB 5 – 6 · 2027<span className="text-amber-400/80" aria-hidden="true"> ◆</span>
                  </span>
                  <span className="h-px w-10 sm:w-20 bg-gradient-to-l from-transparent to-amber-400/80" aria-hidden="true" />
                </div>

                {/* Title centred on the ring; sized against the viewport height so it stays inside it. */}
                <div className="sm:absolute sm:inset-x-0 sm:top-[calc(46.2vh-5rem-var(--tf)/2)]">
                  <h1 ref={heroTitleRef} className="opt-word font-black leading-none uppercase whitespace-nowrap" style={{ fontSize: 'var(--tf)', letterSpacing: '-0.035em' }}>
                    <span className="metal-text">OPTIMUS</span> <span className="yr-text">'27</span>
                  </h1>
                </div>

                <div className="sm:absolute sm:inset-x-0 sm:top-[calc(54.3vh-5rem)] sm:-translate-y-1/2">
                  {/* Organising department */}
                  {/* Two lines at the old tagline's size, so it reads clearly and stays inside the ring */}
                  <p className="font-extrabold tracking-widest text-white max-w-3xl mx-auto uppercase leading-snug" style={{ fontSize: 'clamp(0.78rem, min(1.95vh, 3.3vw), 1.18rem)', textShadow: '0 2px 14px rgba(0,0,0,.7)' }}>
                    <span className="block text-[0.82em] tracking-[0.3em] text-slate-200">Department of</span>
                    <span className="block">Computer Science and Engineering</span>
                  </p>
                </div>

                {/* phones: the open window where the bots stand */}
                <div className="hero-window sm:hidden" aria-hidden="true" />

                {/* Buttons + countdown, starting just inside the bottom of the ring */}
                <div className="relative sm:static">
                  {/* Buttons on the dark floor line below the ring */}
                  <div className="flex flex-row items-stretch justify-center gap-2.5 sm:gap-5 pointer-events-auto sm:absolute sm:inset-x-0 sm:top-[calc(65vh-5rem)]">
                    <button
                      onClick={() => openRegister()}
                      className="tfb tfb-gold group flex-1 min-w-0 sm:flex-none px-2 sm:px-10 py-3 sm:py-4 text-[11px] sm:text-xs tracking-wide sm:tracking-widest whitespace-nowrap"
                    >
                      <span className="tfb-sweep" aria-hidden="true" />
                      <span className="relative">REGISTER NOW</span>
                      <ChevronRight className="relative w-4 h-4 sm:w-5 sm:h-5 group-hover:translate-x-1 transition-transform" />
                    </button>
                    <a
                      href="#roster"
                      onClick={(e) => {
                        // To the start of the roster: its "Choose your leader" heading, with Bumblebee below it.
                        e.preventDefault();
                        toExplored();
                        queueJump(() => jumpTo(document.getElementById('roster')));   // the roster's heading, then Bumblebee first
                      }}
                      className="tfb tfb-blue group flex-1 min-w-0 sm:flex-none px-2 sm:px-10 py-3 sm:py-4 text-[11px] sm:text-xs tracking-wide sm:tracking-widest whitespace-nowrap"
                    >
                      <span className="tfb-sweep" aria-hidden="true" />
                      <span className="relative">MEET THE LEADERS</span>
                      <ChevronRight className="relative w-4 h-4 sm:w-5 sm:h-5 group-hover:translate-x-1 transition-transform" />
                    </a>
                  </div>
                  {/* Countdown stays where it was: below a 52px button row that started at 68.2vh */}
                  <div className="sm:absolute sm:inset-x-0 sm:top-[calc(68.2vh-5rem+52px)]">
                    <Countdown />
                  </div>
                </div>

                {/* Phones: the rest of the fest is one swipe up (or a tap here). Directions and the calendar file are in
                    the footer's Venue column. */}
                <div className="sm:hidden pointer-events-auto">
                  <button type="button" onClick={explore} className="swipe-cue mx-auto flex flex-col items-center gap-0.5" aria-label="Explore the fest">
                    <ChevronRight className="w-5 h-5 -rotate-90 text-amber-300" aria-hidden="true" />
                    <span className="hud-lbl text-[10px]"><span className="hud-dia" aria-hidden="true" />Swipe up to explore</span>
                  </button>
                </div>

              </div>
            </section>

            </div>

            {/* Second page (EXPLORE). Built in advance and kept hidden while the hero page is up, so EXPLORE only
                reveals it (no build-up hitch at the click) and the hero still has nothing to scroll to. */}
            <div className={homePhase === 'hero' && page2Primed ? 'page2-off' : undefined}>
            {/* the headline on its own Transformers backdrop */}
            {/* As its own page the section runs up under the header (its backdrop, not the 3D arena, shows there) */}
            <div className="relative -mt-20">
              <TechnoFestSectionMemo rev={contentRev} full />
            </div>

            {/* Hazard-tape ticker: the key facts at a glance */}
            <FactTapeMemo latest={announcements[0]?.message} rev={contentRev} />

            {/* The rest of the second page stays skipped while EXPLORE (or its reverse) glides: only the headline is
                on screen then, and revealing everything below it in the first frame was a ~100 ms freeze that made
                the switch stutter. It comes in once the glide has landed and the screen is still. */}
            <div className={homePhase !== 'explored' && page2Primed ? 'page2-off' : undefined}>

            {/* Announcements posted from /admin, in their own section (hidden when there are none) */}
            {announcements.length > 0 && (
              /* Opaque dark steel like the sections around it (the 3D scene idles under this page), with the
                 same label style as "Choose your leader"; each update is a small armour plate. */
              <section id="announcements" aria-labelledby="announcements-title" className="ann-sec relative scroll-mt-24">
                <div className="ann-bg absolute inset-0 pointer-events-none" aria-hidden="true" />
                <div className="relative px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto pt-16 pb-20 sm:pt-20 sm:pb-28">
                  <div className="text-center mb-8 space-y-3">
                    <SectionLabel>Latest updates</SectionLabel>
                    <h2 id="announcements-title" className="sec-title">Announcements</h2>
                  </div>
                  <ul className="space-y-3">
                    {announcements.map((a, i) => (
                      <li key={a.id}>
                        <HudBox inner="ann-in flex items-start gap-4 sm:gap-5 px-5 py-4 sm:px-6">
                          {(() => {
                            // the date as a small calendar tile: day, month, year
                            const d = new Date(a.created_at);
                            return (
                              <time dateTime={a.created_at} className="ann-date">
                                <span className="ann-day">{String(d.getDate()).padStart(2, '0')}</span>
                                <span className="ann-mon">{d.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase()}</span>
                                <span className="ann-yr">{d.getFullYear()}</span>
                              </time>
                            );
                          })()}
                          <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                            <div className="hud-lbl">
                              <span className="hud-dia" aria-hidden="true" />
                              {i === 0 ? 'Latest update' : 'Update'}
                            </div>
                            <p className="text-sm sm:text-base font-semibold text-white leading-relaxed break-words">{a.message}</p>
                          </div>
                        </HudBox>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {/* Overall prize-pool cinematic reveal */}
            <PrizePoolSectionMemo rev={contentRev} />

            {/* From the leaders down to the FAQ, one continuous Cybertron-at-night scene sits behind every section
                (CybertronWorld): the leaders stand in front of the city, and every section after them is a see-through
                panel on the same scene, so the site keeps one theme to the end. */}
            <div className="cyb-world">
            <CybertronWorld />
            <div className="cyb-world-in" aria-hidden="true" />

            {/* Events / roster: one row per leader. Boards alternate right / left; on laptops and desktops each
                leader's picture stands in the open half beside its board (plain images: they scroll with the page). */}
            <section id="roster" className="roster-sec relative scroll-mt-24">
              {/* Backdrop: the shared Cybertron night scene (CybertronWorld) — the leaders stand in front of the city.
                  Only a soft glow of the section's own sits on it, faded out at the edges so nothing draws a line. */}
              <div className="roster-glow absolute inset-0 pointer-events-none" aria-hidden="true" />
              {/* energon conduit from the prize section down to the label */}
              <div className="pv-conduit absolute left-1/2 z-20 -top-5 h-[6.25rem] sm:-top-7 sm:h-[6.75rem]" aria-hidden="true"><i /><i /></div>
              <div className="relative px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pt-20 pb-16">
                <div className="text-center max-w-3xl mx-auto mb-10 lg:mb-12 space-y-3">
                  <SectionLabel n="01">The leaders</SectionLabel>
                  <h2 className="sec-title">The AllSpark roster</h2>
                  <p className="text-slate-300 text-sm sm:text-base">
                    Every event of OPTIMUS '27 is commanded by a Transformer. Scroll to meet them, or enter a leader's arena to see their events.
                  </p>
                </div>

                <div className="space-y-8 lg:space-y-12">
                  {STAGE_ORDER.map(({ key, card }, idx) => {
                    const h = heroByKey(key)!;
                    const ht = THEME[h.theme];
                    const hex = CURSOR_HEX[h.theme];
                    return (
                      <div key={key} data-stage-row={key} data-card={card} className="relative">
                        <div data-jump-in className={`flex items-center lg:gap-8 ${card === 'right' ? 'lg:flex-row' : 'lg:flex-row-reverse'}`}>
                        {/* the leader, standing in the open half beside its board */}
                        <div className="roster-bot hidden lg:block relative flex-1 self-stretch" aria-hidden="true">
                          <img
                            src={BASE + `assets/bots/${key}.webp`} alt="" width={600} height={930} decoding="async"
                            className="absolute left-1/2 bottom-[-5%] -translate-x-1/2 h-[110%] max-h-[460px] w-auto max-w-none select-none"
                            style={{ filter: `drop-shadow(0 0 26px ${hex}40)` }}
                            draggable={false}
                          />
                        </div>
                        <button
                          onClick={() => goHero(h.key)}
                          className="leader-card hud-box hud-box-xl group w-full lg:w-[min(52%,760px)] text-left relative"
                          style={{ ['--c' as string]: hex }}
                        >
                          <div className="hud-box-in p-6 sm:p-8 lg:p-10 overflow-hidden">
                          {/* Hover: the card lifts, a light sweep crosses it and corner brackets lock on in the leader's colour */}
                          <span className="lc-sweep" aria-hidden="true" />
                          {['lc-tr', 'lc-bl'].map((c) => <span key={c} className={`lc-corner ${c}`} aria-hidden="true" />)}
                          <div className={`absolute -top-12 ${card === 'right' ? '-right-12' : '-left-12'} w-48 h-48 rounded-full bg-gradient-to-br ${ht.grad} opacity-15 blur-3xl`} />
                          <div className="relative space-y-3">
                            {/* Arena number and what it holds, then the leader's name in its colour */}
                            <HudLabel>{String(idx + 1).padStart(2, '0')} · {h.tagline}</HudLabel>
                            <h3 className="hud-title text-5xl sm:text-6xl lg:text-7xl" style={{ color: hex, textShadow: `0 0 28px ${hex}40` }}>{h.name}</h3>
                          </div>
                          <p className="relative mt-4 text-slate-300 text-sm sm:text-base lg:text-lg leading-relaxed">{h.lore}</p>
                          <div className="relative mt-6 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
                            {/* Prize pool as a readout; the workshop arena shows what you gain instead */}
                            <div className="min-w-0">
                              <div className="flex items-baseline gap-x-2 flex-wrap">
                                <span className="hud-val text-4xl sm:text-5xl">{h.prizePool ? inr(h.prizePool) : 'Certified'}</span>
                                <span className="hud-sub">{h.prizePool ? 'Prize pool' : 'Hands-on'}</span>
                              </div>
                              <HudBar on={h.events.length} of={h.events.length} className="mt-3 max-w-[15rem]" />
                              <span className="mt-1.5 block hud-rank text-slate-400">{String(h.events.length).padStart(2, '0')} {h.events.length === 1 ? 'event' : 'events'}</span>
                            </div>
                            <span className={`inline-flex items-center gap-2 px-6 py-3.5 ${ht.btn} text-xs lg:text-sm font-black tracking-widest`}>
                              ENTER ARENA <ChevronRight className="w-4 h-4" />
                            </span>
                          </div>
                          </div>
                        </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Fest passes — same arena backdrop as the events section (the 3D floor shows through,
                dark-steel fade at the bottom, vignette edges) with the passes as a deck of
                Cybertronian access keys: overlapping cut-corner cards, the one you point at slides
                up out of the deck. Phones and tablets get a plain grid. */}
            <section id="passes" className="relative scroll-mt-20 overflow-hidden">
              {/* The pass rack: the passes' own backdrop (the 3D arena belongs to the home page only) is dark steel
                  with a blueprint grid; the four passes hang from a steel bar on lanyards */}
              <div className="pv2-bg absolute inset-0 pointer-events-none" aria-hidden="true">
                <div className="pv2-grid absolute inset-0" />
              </div>
              <div className="relative px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto py-20 sm:py-24" data-jump-in>
                <div className="text-center max-w-3xl mx-auto mb-12 lg:mb-14 space-y-3">
                  <SectionLabel n="02">Fest passes</SectionLabel>
                  <h2 className="sec-title">Choose your pass</h2>
                  <p className="text-slate-300 text-sm sm:text-base">
                    One pass, many arenas. Pick the access that fits your mission for Feb 5 – 6, 2027.
                  </p>
                  <p className="hidden lg:block text-[10px] font-mono tracking-[0.4em] text-white">HOVER A PASS · CLICK TO BOOK</p>
                </div>

                <div className={`pass-deck ${deckPass === null ? 'is-rest' : ''}`} onMouseLeave={() => setDeckPass(null)}>
                  {/* the steel bar the passes hang from (laptops; phones and tablets give each pass its own short bar) */}
                  <div className="pass-rail" aria-hidden="true"><i /><i /></div>
                  {(['hackathon', 'exclusive', 'twoday', 'oneday'] as PassId[]).map((id, i, all) => {   // ₹499 · ₹499 · ₹399 · ₹299
                    const p = passById(id);
                    const hex = CURSOR_HEX[p.theme];
                    const meta: Record<PassId, { term: string }> = {
                      hackathon: { term: '24-HOUR · TEAMS OF 3 – 4 + MENTOR (OPTIONAL)' },
                      exclusive: { term: '2-DAY · ALL ACCESS' },
                      oneday: { term: '1-DAY · FEB 5 OR 6' },
                      twoday: { term: '2-DAY · FEB 5 & 6' }
                    };
                    const on = deckPass === i;
                    return (
                      <div
                        key={p.id}
                        className={`pass-slot ${on ? 'pass-on' : ''}`}
                        style={{ ['--c' as string]: hex, zIndex: on ? 20 : deckPass === null ? all.length - i : all.length - Math.abs(i - deckPass) }}
                        onMouseEnter={() => setDeckPass(i)}
                        onFocus={() => setDeckPass(i)}
                      >
                      <span className="pass-strap" aria-hidden="true"><b /></span>
                      <div className="pass-card" onClick={() => openRegister(p.id)}>
                        <div className="pass-in">
                          {/* Header strip: index, name, energon hazard stripes, access tag */}
                          <div className="pass-head">
                            <span className="font-mono text-[11px] font-bold" style={{ color: hex }}>{String(i + 1).padStart(2, '0')}</span>
                            <h3 className="text-sm sm:text-base font-black tracking-[0.12em] uppercase text-white whitespace-nowrap">{p.name}</h3>
                            <span className="pass-hatch" aria-hidden="true" />
                          </div>
                          <div className="relative p-6 sm:p-7 flex flex-col flex-1">
                            <p className="text-[11px] font-mono tracking-widest" style={{ color: hex }}>{meta[id].term}</p>
                            <p className="mt-2 text-slate-300 text-sm leading-relaxed min-h-[2.75rem]">{p.blurb}</p>
                            <div className="mt-5 flex items-baseline gap-2">
                              <span className="font-num font-bold leading-none text-4xl sm:text-5xl text-white">{inr(p.price)}</span>
                              <span className="flex flex-col leading-tight">
                                <span className="text-[11px] text-slate-400">{p.team ? 'Per Member' : 'Per Participant'}</span>
                                {/* deliberately quiet: the price is what should catch the eye */}
                                <span className="text-[9px] tracking-wide text-slate-500">Excludes GST</span>
                              </span>
                            </div>
                            <ul className="mt-5 space-y-2.5 text-sm text-slate-300 flex-1">
                              {p.perks.map((perk) => (
                                <li key={perk} className="flex items-start gap-2.5">
                                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45" style={{ background: hex }} /> {perk}
                                </li>
                              ))}
                            </ul>
                            <button
                              onClick={(e) => { e.stopPropagation(); openRegister(p.id); }}
                              className="pass-book mt-7 self-start inline-flex items-center gap-2 font-mono text-[11px] font-bold tracking-[0.3em] py-3 -my-3"
                              style={{ color: hex }}
                            >
                              BOOK PASS <ChevronRight className="w-4 h-4" />
                            </button>
                            {/* Big outlined index, bottom-right, like a stamped part number */}
                            <span className="pass-num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                          </div>
                        </div>
                      </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>


            <TimelineSectionMemo rev={contentRev} />

            <GuestsSectionMemo guests={GUESTS} rev={contentRev} />

            <SponsorsSectionMemo sponsors={SPONSORS} rev={contentRev} />

            {/* Photos uploaded in the admin panel; the section is not there at all until there is at least one */}
            <GallerySectionMemo rev={contentRev} />

            <ContactSectionMemo rev={contentRev} />

            <FaqSectionMemo rev={contentRev} />
            </div>
            </div>
            </div>

          </>
        ) : (
          /* ======================= HERO PAGE ======================= */
          (() => { const leaderEvents = [...active.events].sort((x, y) => (EVENT_SCHEDULE[x.id]?.day ?? 0) - (EVENT_SCHEDULE[y.id]?.day ?? 0)); return (
          /* Two parts: the stage (the leader's identity on the left, a few readouts on the far right, the middle
             left clear for the robot) and, scrolling down, the full briefing of its events (tabs when it has more
             than one). */
          <section key={active.key} className="leader-page">
            <div className="relative min-h-[calc(100svh-5rem)] px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pt-8 pb-4 lg:pb-24 flex flex-col">
              <div className="flex-1 grid lg:grid-cols-[minmax(0,26rem)_1fr_19rem] gap-8 items-center">
                {/* Left: who this leader is */}
                <div className="space-y-5 hero-in" style={{ animationDelay: introDelay(0) }}>
                  <h1
                    className={`leading-[.9] font-black uppercase bg-clip-text text-transparent bg-gradient-to-r ${t.titleGrad}`}
                    style={{ fontFamily: "'Archivo', sans-serif", fontStretch: '62%', fontSize: 'clamp(3.2rem, 6vw, 5.6rem)', letterSpacing: '.01em' }}
                  >
                    {active.name}
                  </h1>
                  <p className={`text-lg sm:text-2xl font-extrabold tracking-wide uppercase ${t.text}`}>{active.tagline}</p>
                  {/* phones and tablets: an open window where the robot stands, between the name and the rest */}
                  <div className="lg:hidden h-[46svh]" aria-hidden="true" />
                  <div className="leader-mob-panel space-y-5">
                  <p className="text-slate-300 leading-relaxed text-sm sm:text-base max-w-md">{active.lore}</p>
                  <div className="pt-1">
                    <button onClick={() => openRegister(active.kind === 'main' ? 'hackathon' : 'oneday')} className={`px-7 py-3.5 ${t.btn} text-xs sm:text-sm font-black tracking-widest`}>
                      REGISTER FOR {active.name}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {HEROES.filter((h) => h.key !== active.key).map((h) => (
                      <button key={h.key} onClick={() => goHero(h.key)} className={`group inline-flex items-center gap-2 px-5 py-3 ${THEME[h.theme].btn} text-[11px] sm:text-xs font-black tracking-widest`}>
                        {h.name}
                        <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                      </button>
                    ))}
                  </div>
                  </div>
                </div>

                {/* Middle: open floor for the robot */}
                <div className="hidden lg:block" aria-hidden="true" />

                {/* Right edge: arena intel (reactor dial + events by day); an event opens its briefing below */}
                <div className="hero-in leader-mob-panel leader-mob-cont" style={{ animationDelay: introDelay(0.1) }}>
                  <ArenaIntel
                    hero={active}
                    events={leaderEvents}
                    onPick={(i) => { setEvTab(i); document.getElementById('briefing')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                  />
                </div>
              </div>

              {/* Down to the briefing */}
              <button
                onClick={() => document.getElementById('briefing')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="brief-hint hero-in absolute inset-x-0 mx-auto w-max bottom-6 hidden lg:flex flex-col items-center gap-1"
                style={{ animationDelay: introDelay(0.2) }}
              >
                {/* right padding = the diamond and its gap (less the trailing letter-spacing), so the words sit on centre */}
                <span className="hud-lbl" style={{ paddingRight: 'calc(6px + .5rem - .16em)' }}><span className="hud-dia" aria-hidden="true" />Mission briefing</span>
                <ChevronRight className="w-5 h-5 rotate-90 text-amber-300" aria-hidden="true" />
              </button>
            </div>

            {/* The briefing: every detail of the event, right on the page. With several events, the choices run
                down the left of the briefing (day order), so switching never needs a scroll back up. */}
            <div id="briefing" className={`brief-sec relative scroll-mt-20 ${introPlaying ? 'intro-wait' : 'intro-show'}`}>
              <div className="relative px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pt-10 lg:pt-16 pb-28 lg:pb-6">
                <div className="flex flex-wrap items-center gap-3 sm:gap-4 mb-5" style={{ ['--c' as string]: CURSOR_HEX[active.theme] } as React.CSSProperties}>
                  <span className="pass-hatch shrink-0 hidden sm:block" style={{ ['--c' as string]: CURSOR_HEX[active.theme] }} aria-hidden="true" />
                  <h2 className="text-lg sm:text-xl font-black uppercase tracking-wide text-white sm:whitespace-nowrap" style={{ fontStretch: '110%' }}>
                    Events under <span className={t.text}>{active.name}</span>
                  </h2>
                  <span className="ev-count shrink-0"><b>{String(leaderEvents.length).padStart(2, '0')}</b> {leaderEvents.length === 1 ? 'EVENT' : 'EVENTS'}</span>
                  <span className="hidden sm:block flex-1 h-px bg-gradient-to-r from-slate-500/60 to-transparent" />
                </div>
                <div className={leaderEvents.length > 1 ? 'grid lg:grid-cols-[15rem_minmax(0,1fr)] gap-3 lg:gap-4 items-stretch' : ''}>
                  {leaderEvents.length > 1 && (
                    <div className="brief-tabs grid grid-cols-2 lg:flex lg:flex-col gap-3" role="tablist" aria-label={`Events under ${active.name}`}>
                      {leaderEvents.map((ev, i) => {
                        const on = i === Math.min(evTab, leaderEvents.length - 1);
                        return (
                          <button
                            key={ev.id}
                            role="tab"
                            aria-selected={on}
                            onClick={() => setEvTab(i)}
                            className={`brief-tab hud-box text-left lg:flex-1 ${on ? 'is-on' : ''}`}
                            style={{ ['--c' as string]: CURSOR_HEX[active.theme] } as React.CSSProperties}
                          >
                            <span className="hud-box-in flex flex-col justify-center px-4 py-3 lg:px-5">
                              <span className="hud-rank">{String(i + 1).padStart(2, '0')} · {DAY_LABEL(ev.id)?.value ?? KIND_LABEL[EVENT_SCHEDULE[ev.id]?.kind ?? 'nontech']}</span>
                              <span className="brief-tab-title block mt-1">{ev.title}</span>
                              <span className="hidden lg:block mt-2 text-xs font-semibold text-amber-300/90 leading-snug">{ev.tag}</span>
                              <span className="hidden lg:block mt-2 hud-sub text-slate-400">{ev.prize.startsWith('₹') ? `${ev.prize} prize` : 'Certificate'}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {(() => {
                    const ev = leaderEvents[Math.min(evTab, leaderEvents.length - 1)];
                    return (
                      <HudBox big className="brief-card" key={ev.id} inner="px-5 py-6 sm:px-8 sm:py-8">
                        <EventBriefing
                          ev={ev}
                          leader={active}
                          btn={t.btn}
                          onRegister={() => openRegister(ev.id === 'hackathon' ? 'hackathon' : 'oneday')}
                        />
                      </HudBox>
                    );
                  })()}
                </div>
              </div>
            </div>
          </section>
          ); })()
        )}

      </main>

      {/* ===================== REGISTER MODAL ===================== */}
      {/* Before an Optimus ID exists, the "get your ID first" screen wears the colours of the leader
          page it was opened from (Megatron red, Shockwave violet …); the pass form keeps its pass colour. */}
      {isRegisterOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85" onClick={() => { setIsRegisterOpen(false); setRegisterSuccess(false); }}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Registration"
            onClick={(e) => e.stopPropagation()}
            className={`reg-hud hud-box hud-box-xl w-full ${profile && !registerSuccess && !regClosed ? 'max-w-lg lg:max-w-5xl' : 'max-w-lg'}`}
          >
          <div className="hud-box-in reg-scroll p-6 sm:p-8 lg:px-9 lg:py-6 space-y-6 lg:space-y-4 relative max-h-[92vh] overflow-y-auto">
            <button onClick={() => { setIsRegisterOpen(false); setRegisterSuccess(false); }} aria-label="Close" className="reg-close absolute top-5 right-5 p-2 text-slate-300 hover:text-white">
              <X className="w-5 h-5" />
            </button>

            {regClosed && !registerSuccess ? (
              <div className="text-center space-y-5 py-4">
                <HudLabel>Fest pass registration</HudLabel>
                <h3 className="hud-title text-4xl sm:text-5xl">Registrations are closed</h3>
                <p className="text-sm text-slate-300">Thank you for the response. Registration for OPTIMUS '27 has closed. If you already registered, your pass and QR are on My Pass.</p>
                <button onClick={() => { setIsRegisterOpen(false); goMyPass(); }} className="tfb tfb-gold w-full py-4 text-xs tracking-[0.2em]">OPEN MY PASS</button>
              </div>
            ) : !profile && !registerSuccess ? (
              <div className="text-center space-y-5 py-4">
                <div className="reg-badge" aria-hidden="true"><span><img src={BASE + 'assets/logo-hd.webp'} alt="" /></span></div>
                <div className="space-y-2">
                  <h3 className="hud-title text-3xl sm:text-4xl">Get your Optimus ID first</h3>
                  <p className="text-sm text-slate-400">
                    Registration, team entry and certificates all use your Optimus ID. Get yours in a minute, then come back to register.
                  </p>
                </div>
                <button onClick={goMyPass} className="tfb tfb-gold w-full py-4 text-xs tracking-[0.2em]">
                  GET OPTIMUS ID
                </button>
              </div>
            ) : !registerSuccess ? (
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                <div className="space-y-1 lg:pr-14">
                  <HudLabel>Fest pass registration</HudLabel>
                  <div className="lg:flex lg:items-end lg:justify-between lg:gap-6">
                    <h3 className="hud-title text-4xl sm:text-5xl pt-1">Get your fest pass</h3>
                    <p className="text-xs text-slate-400 lg:pb-1.5 lg:text-right">OPTIMUS '27 · KPR Institute of Engineering and Technology · Feb 5 – 6, 2027</p>
                  </div>
                </div>

                <div className="grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-x-7 gap-y-3 pt-1 items-start">
                  <div className="space-y-3 lg:space-y-2.5 min-w-0">
                  <div>
                    <label className="reg-lbl">SELECT PASS</label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {PASSES.map((p) => {
                        const on = p.id === formData.pass;
                        const ptk = THEME[p.theme];
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setFormData((f) => ({ ...f, pass: p.id, events: [] }))}
                            className={`reg-tile text-left px-3 py-2.5 rounded-xl border transition-colors ${on ? `${ptk.ring} bg-slate-950` : 'border-slate-800 bg-slate-950/80 hover:border-slate-600'}`}
                          >
                            <span className={`block text-[10px] font-mono font-bold tracking-widest ${on ? ptk.text : 'text-slate-400'}`}>{p.name}</span>
                            <span className="block mt-1 hud-val text-2xl">
                              {inr(p.price)}<span className="text-[10px] font-mono font-normal normal-case tracking-normal text-slate-500"> / {p.team ? 'member' : 'person'}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-2 text-[11px] text-slate-400 lg:line-clamp-2">{pass.blurb} {pass.perks.join(' · ')}.</p>
                  </div>

                  {pass.pickDay && (
                    <div>
                      <label className="reg-lbl">CHOOSE YOUR DAY</label>
                      <div className="grid grid-cols-2 gap-2">
                        {FEST_DAYS.map((d, i) => (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={formData.day === i}
                            onClick={() => setFormData((f) => ({ ...f, day: i, events: f.events.filter((id) => EVENT_SCHEDULE[id]?.day === i) }))}
                            className={`px-4 py-3 rounded-xl border text-xs font-mono font-bold tracking-widest transition-colors ${formData.day === i ? `${pt.ring} ${pt.text} bg-slate-950` : 'border-slate-800 bg-slate-950/80 text-slate-400 hover:border-slate-600'}`}
                          >
                            DAY {i + 1} · {d}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {(pass.id === 'oneday' || pass.id === 'twoday') && (
                    <EventPicker
                      pass={pass.id}
                      day={formData.day}
                      selected={formData.events}
                      onChange={(events) => setFormData((f) => ({ ...f, events }))}
                      ring={pt.ring}
                      text={pt.text}
                    />
                  )}
                  {pass.id === 'exclusive' && (
                    <p className="text-[11px] text-slate-400">
                      All presentations, workshops and non-technical events are included on both days. Your QR will list them all.
                    </p>
                  )}

                  {pass.team && (
                    <div className="grid lg:grid-cols-2 gap-3">
                    <div>
                      <label className="reg-lbl">TEAM NAME</label>
                      <input
                        type="text" required placeholder="e.g., Cyber Knights"
                        value={formData.teamName}
                        onChange={(e) => { const v = e.target.value; setFormData((f) => ({ ...f, teamName: v })); }}
                        className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-sm focus:outline-none focus:border-slate-500"
                      />
                    </div>
                    <div>
                      <label className="reg-lbl">TEAM SIZE</label>
                      <div className="grid grid-cols-2 gap-2">
                        {Array.from({ length: pass.team.max - pass.team.min + 1 }, (_, i) => pass.team!.min + i).map((n) => (
                          <button
                            key={n}
                            type="button"
                            aria-pressed={formData.teamSize === n}
                            onClick={() => setFormData((f) => ({ ...f, teamSize: n }))}
                            className={`px-3 py-3 rounded-xl border text-xs font-mono font-bold tracking-widest transition-colors ${formData.teamSize === n ? `${pt.ring} ${pt.text} bg-slate-950` : 'border-slate-800 bg-slate-950/80 text-slate-400 hover:border-slate-600'}`}
                          >
                            {n} MEMBERS
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="hidden lg:block lg:col-span-2 text-[11px] text-slate-500">Every teammate needs their own Optimus ID. Ask them to get one from MY PASS first.</p>
                    </div>
                  )}

                  </div>
                  <div className="space-y-3 lg:space-y-2.5 min-w-0">
                  {/* The signed-in participant: team leader on a team pass, the pass holder otherwise. */}
                  <HudBox label={pass.team ? 'Team leader' : 'Pass holder'} inner="px-4 py-3.5">
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="hud-val text-2xl truncate">{profile?.name}</p>
                        <p className="mt-1 text-[11px] text-slate-400 truncate">{profile?.college}</p>
                      </div>
                      <span className="shrink-0 hud-sub text-xs">{profile?.id}</span>
                    </div>
                  </HudBox>

                  {pass.team && teamMembers.map((m, i) => {
                    const check = memberChecks[i];
                    const status: Record<MemberCheck, [string, string]> = {
                      'ok': ['text-emerald-400', 'VERIFIED'],
                      'bad-format': ['text-slate-500', 'ID FORMAT: OPT27-0000'],
                      'not-found': ['text-rose-400', 'NO SUCH OPTIMUS ID'],
                      'name-mismatch': ['text-rose-400', 'NAME DOES NOT MATCH THIS ID'],
                      'duplicate': ['text-rose-400', 'ALREADY IN TEAM'],
                      'busy': ['text-rose-400', 'ALREADY IN ANOTHER TEAM FOR THIS EVENT']
                    };
                    // functional update: two fields changing in one tick (autofill, fast typing) must not overwrite each other
                    const setMember = (patch: Partial<{ id: string; name: string }>) => setFormData((f) => {
                      const members = [...f.members];
                      members[i] = { ...members[i], ...patch };
                      return { ...f, members };
                    });
                    return (
                      <div key={i} className="space-y-1.5 lg:space-y-1">
                        <div className="lg:grid lg:grid-cols-[6.3rem_minmax(0,1fr)_minmax(0,1.25fr)] lg:gap-2 lg:items-center">
                        <div className="flex items-center justify-between gap-3 mb-1.5 lg:mb-0">
                          <label className="reg-lbl !mb-0 whitespace-nowrap lg:!tracking-[0.1em]">MEMBER {i + 2}</label>
                          {check && <span className={`lg:hidden text-[10px] font-mono font-bold tracking-widest ${status[check][0]}`}>{status[check][1]}</span>}
                        </div>
                        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 lg:contents">
                          <input
                            type="text" required placeholder="OPT27-0000" spellCheck={false} autoCapitalize="characters"
                            aria-label={`Member ${i + 2} Optimus ID`}
                            value={m.id}
                            onChange={(e) => setMember({ id: e.target.value.toUpperCase() })}
                            className="w-full px-3 py-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-sm font-mono focus:outline-none focus:border-slate-500"
                          />
                          <input
                            type="text" required placeholder="NAME IN CAPITALS"
                            aria-label={`Member ${i + 2} name`}
                            value={m.name}
                            onChange={(e) => setMember({ name: e.target.value })}
                            className="w-full px-3 py-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-sm focus:outline-none focus:border-slate-500"
                          />
                        </div>
                        </div>
                        {check && <p className={`hidden lg:block text-right text-[10px] font-mono font-bold tracking-widest ${status[check][0]}`}>{status[check][1]}</p>}
                      </div>
                    );
                  })}
                  {pass.team && (
                    <p className="lg:hidden text-[11px] text-slate-500">Every teammate needs their own Optimus ID. Ask them to get one from MY PASS first.</p>
                  )}

                  {/* Order summary */}
                  <HudBox label="Summary" inner="px-4 py-3.5"><div className="mt-2.5 font-mono text-xs space-y-1.5">
                    <div className="flex justify-between gap-3 text-slate-400">
                      <span>{pass.name}</span>
                      <span>{inr(pass.price)} × {passQty} {pass.team ? 'members' : 'person'}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-slate-400">
                      <span>VALID</span>
                      <span>{passValid}</span>
                    </div>
                    <div className="flex justify-between gap-3 pt-2 mt-1 border-t border-slate-800 text-sm">
                      <span className="font-bold text-slate-200">TOTAL</span>
                      <span className="text-right leading-tight">
                        <span className="block hud-val text-3xl text-amber-300">{inr(passTotal)}</span>
                        <span className="block text-[9px] font-normal tracking-wide text-slate-500">Excludes GST</span>
                      </span>
                    </div>
                  </div></HudBox>

                <button type="submit" className="tfb tfb-gold w-full py-4 text-xs tracking-[0.2em] mt-2">
                  GENERATE PASS · {inr(passTotal)}
                </button>
                  </div>
                </div>
              </form>
            ) : (
              <div className="text-center space-y-6 py-2">
                <div className={`p-6 rounded-3xl tf-plate bg-slate-950 border ${pt.ring} ${pt.glow} text-left space-y-4`}>
                  <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                    <div className="flex items-center gap-2">
                      <Zap className={`w-5 h-5 ${pt.text}`} />
                      <span className="font-black tracking-widest text-sm uppercase">OPTIMUS '27</span>
                    </div>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${pt.chip}`}>{pass.name}</span>
                  </div>
                  <div className="space-y-2 font-mono text-xs">
                    {pass.team && (
                      <div className="flex justify-between gap-3"><span className="text-slate-500">TEAM:</span><span className="text-white font-bold text-right">{formData.teamName}</span></div>
                    )}
                    <div className="flex justify-between gap-3"><span className="text-slate-500">{pass.team ? 'LEADER:' : 'NAME:'}</span><span className="text-slate-300 text-right">{profile?.name} · {profile?.id}</span></div>
                    {pass.team && (
                      <div className="flex justify-between gap-3"><span className="text-slate-500">MEMBERS:</span><span className="text-slate-300 text-right">{teamMembers.map((m) => `${normalizeName(m.name)} · ${m.id}`).join(', ')}</span></div>
                    )}
                    <div className="flex justify-between gap-3"><span className="text-slate-500">COLLEGE:</span><span className="text-slate-300 text-right">{profile?.college}</span></div>
                    {(pass.id === 'oneday' || pass.id === 'twoday') && (
                      <div className="flex justify-between gap-3"><span className="text-slate-500">EVENTS:</span><span className="text-slate-300 text-right">{formData.events.map(eventTitle).join(', ')}</span></div>
                    )}
                    <div className="flex justify-between gap-3"><span className="text-slate-500">VALID:</span><span className={`${pt.text} text-right`}>{passValid}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">AMOUNT:</span><span className="text-white font-bold text-right">{inr(passTotal)}</span></div>
                  </div>
                  <div className="pt-2 flex items-center justify-between border-t border-slate-800">
                    <div className="flex items-center gap-2 text-slate-400 text-[10px] font-mono">
                      <QrCode className={`w-10 h-10 ${pt.text}`} />
                      <span>PRESENT AT THE FEST GATE</span>
                    </div>
                    <Trophy className={`w-8 h-8 ${pt.text}`} />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 font-mono">
                  {BACKEND_ENABLED
                    ? 'Registered. Open MY PASS on the day: its QR is scanned at the gate and at each of your events. Payment is collected separately.'
                    : 'Demo confirmation only — connect the backend to store real registrations.'}
                </p>
                <button
                  onClick={() => { setIsRegisterOpen(false); setRegisterSuccess(false); }}
                  className="tfb tfb-gold w-full py-3.5 text-xs tracking-[0.2em]"
                >
                  DONE
                </button>
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {/* ===================== FOOTER ===================== */}
      {/* Home page only, below the hero (not on a leader page, My Pass or the certificate page) */}
      {!active && !subPage && homePhase !== 'hero' && (
      <footer className="cyb-footer relative z-10 pt-14 pb-28 lg:pb-10 text-slate-400 overflow-hidden">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          {/* Link columns */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-10">
            {([
              {
                title: 'EXPLORE',
                links: [
                  { label: 'HOME', on: goHome },
                  ...HEROES.map((h) => ({ label: h.name, on: () => goHero(h.key) }))
                ]
              },
              {
                title: 'PARTICIPATE',
                links: [
                  { label: 'PASSES & TICKETS', on: goPasses },
                  { label: 'REGISTER', on: () => openRegister() },
                  { label: 'MY PASS', on: goMyPass },
                  { label: 'FOOD & STAY', on: goFood },
                  { label: 'CERTIFICATE', on: goCertificate }
                ]
              }
            ] as { title: string; links: { label: string; on?: () => void; href?: string; download?: string }[] }[]).map((col) => (
              <div key={col.title} className="space-y-4">
                <p className="font-plex text-[11px] font-semibold tracking-[0.35em] text-slate-500">{col.title}</p>
                <ul className="space-y-0.5 sm:space-y-3">
                  {col.links.map((l) => {
                    // phones: a taller tap area (py) with the gaps between links trimmed to match
                    const cls = 'font-plex text-[13px] font-bold tracking-wider text-slate-300 hover:text-white transition-colors py-2 sm:py-0';
                    return (
                      <li key={l.label}>
                        {l.on ? (
                          <button onClick={l.on} className={`${cls} text-left`}>{l.label}</button>
                        ) : l.href ? (
                          <a
                            href={l.href}
                            {...(l.download ? { download: l.download } : { target: '_blank', rel: 'noopener noreferrer' })}
                            className={`${cls} inline-flex items-center gap-1.5`}
                          >
                            {l.label} {l.download ? <CalendarPlus className="w-3.5 h-3.5" /> : <MapPin className="w-3.5 h-3.5" />}
                          </a>
                        ) : (
                          <span className="font-plex text-[13px] font-semibold tracking-wider text-slate-400">{l.label}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {/* Social keys: the link an admin set in the panel (Events tab), else KPRIET's own page */}
            <div className="space-y-4">
              <p className="font-plex text-[11px] font-semibold tracking-[0.35em] text-slate-500">FOLLOW</p>
              <div className="flex items-center gap-3">
                {(['youtube', 'instagram', 'linkedin'] as SocialId[]).map((id) => {
                  const net = SOCIAL_NETWORKS.find((n) => n.id === id)!;
                  const Icon = net.icon;
                  const href = SOCIAL[id] || SOCIAL_DEFAULTS[id];
                  return (
                    <a key={id} href={href} target="_blank" rel="noopener noreferrer" aria-label={`OPTIMUS '27 on ${net.label}`} title={net.label} className="soc-key">
                      <Icon className="w-[18px] h-[18px]" />
                    </a>
                  );
                })}
              </div>
            </div>
          </div>

          {/* The name, as big as the page is wide: brushed silver fading into the dark, '27 in gold */}
          <div className="ft-mark mt-14 sm:mt-16 select-none" aria-hidden="true">
            <span className="ft-mark-a">OPTIMUS</span> <span className="ft-bulb"><svg viewBox="-12 -12 64 76" className="ft-bulb-svg">
              <g className="fb-rays" strokeLinecap="round">
                {[-160, -125, -90, -55, -20].map((a) => {
                  const r = (a * Math.PI) / 180;
                  return <line key={a} x1={20 + Math.cos(r) * 20} y1={18 + Math.sin(r) * 20} x2={20 + Math.cos(r) * 29} y2={18 + Math.sin(r) * 29} />;
                })}
              </g>
              <path className="fb-glass" d="M20 3a15 15 0 0 1 15 15c0 6-3.5 9.5-6 12.5-1.6 1.9-2.5 4-2.5 6.5v2h-13v-2c0-2.5-.9-4.6-2.5-6.5C8.5 27.5 5 24 5 18A15 15 0 0 1 20 3z" />
              <path className="fb-fil" d="M14.5 31l2.8-8 2.7 5.5 2.7-5.5 2.8 8" />
              <rect className="fb-base" x="13" y="41" width="14" height="4" rx="1.5" />
              <rect className="fb-base" x="13" y="46.5" width="14" height="4" rx="1.5" />
              <path className="fb-base" d="M15 52h10l-2.5 5h-5z" />
            </svg></span><span className="ft-mark-b">27</span>
          </div>

          <div className="h-px bg-slate-800/80" />

          {/* Bottom row */}
          {/* lg: room on the right for the floating AUDIO pill */}
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-5 lg:pr-36">
            <p className="font-plex text-[11px] font-semibold tracking-[0.2em] text-slate-500 text-center sm:text-left">
              © 2027 OPTIMUS '27 · KPR INSTITUTE OF ENGINEERING AND TECHNOLOGY
            </p>
            <button
              onClick={goHome}
              className="inline-flex items-center gap-2 rounded-full border border-slate-700/80 px-5 py-2.5 font-plex text-xs font-bold tracking-widest text-slate-200 hover:border-slate-500 hover:text-white"
            >
              HOME <ChevronRight className="w-4 h-4 -rotate-90" />
            </button>
          </div>
        </div>
      </footer>
      )}

      {/* ============ AUDIO PILL — bottom-right music toggle (phones use the action bar) ============ */}
      {gate === 'gone' && (
        <button
          onClick={toggleSound}
          aria-label={soundEnabled ? 'Mute music' : 'Play music'}
          aria-pressed={soundEnabled}
          className="hidden lg:inline-flex fixed right-6 bottom-6 z-50 items-center gap-2.5 rounded-full border border-slate-700/80 bg-slate-950/85 px-4 py-2.5 font-plex text-xs font-bold tracking-widest text-slate-200 hover:border-slate-500 hover:text-white"
        >
          {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
          <span className={`flex items-end gap-[3px] h-3.5 ${soundEnabled ? 'text-amber-400' : 'text-slate-600'}`} aria-hidden="true">
            {[0.45, 0.8, 0.6, 1].map((h, i) => (
              <span
                key={i}
                className={`w-[3px] rounded-sm bg-current ${soundEnabled ? 'eq-bar' : ''}`}
                style={{ height: `${h * 100}%`, animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </span>
          {soundEnabled ? 'AUDIO' : 'MUTED'}
        </button>
      )}

      {/* ============ PHONE ACTION BAR — thumb-reach navigation (hidden from the lg breakpoint up) ============ */}
      {gate === 'gone' && (
        <nav
          aria-label="Quick navigation"
          className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-slate-700/70 bg-slate-950/95 px-2 pt-1.5 grid grid-cols-5 gap-1 items-center"
          style={{ paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom))' }}
        >
          {([
            { label: 'HOME', icon: <Home className="w-5 h-5" />, on: goHome, current: !active && !subPage && (navSection === 'home' || navSection === 'contact'), tone: 'text-amber-400' },
            { label: 'LEADERS', icon: <Users className="w-5 h-5" />, on: goRoster, current: !!active || (!subPage && navSection === 'leaders'), tone: active ? t.text : 'text-cyan-400' },
            { label: 'PASSES', icon: <Ticket className="w-5 h-5" />, on: goPasses, current: !active && !subPage && navSection === 'passes', tone: 'text-fuchsia-400' }
          ] as const).map((b) => (
            <button
              key={b.label}
              onClick={b.on}
              aria-current={b.current ? 'page' : undefined}
              className={`relative flex flex-col items-center gap-0.5 py-1.5 rounded-lg text-[9px] font-mono font-bold tracking-widest active:scale-95 transition-colors duration-300 ${b.current ? b.tone : 'text-slate-400'}`}
            >
              {/* the "light": a glowing bar over the tab you are on, in that tab's colour */}
              <span
                aria-hidden="true"
                className={`absolute -top-1.5 inset-x-3 h-0.5 rounded-full bg-current shadow-[0_0_10px_currentColor] transition-opacity duration-300 ${b.current ? 'opacity-100' : 'opacity-0'}`}
              />
              {b.icon}
              {b.label}
            </button>
          ))}
          <button
            onClick={toggleSound}
            aria-label={soundEnabled ? 'Mute music' : 'Play music'}
            className="flex flex-col items-center gap-0.5 py-1.5 rounded-lg text-[9px] font-mono font-bold tracking-widest text-slate-400 active:scale-95"
          >
            {soundEnabled ? <Volume2 className={`w-5 h-5 ${t.text}`} /> : <VolumeX className="w-5 h-5" />}
            {soundEnabled ? 'SOUND' : 'MUTED'}
          </button>
          <button
            onClick={() => openRegister()}
            className={`py-3 rounded-xl ${t.btn} text-[11px] font-black tracking-widest active:scale-95`}
          >
            REGISTER
          </button>
        </nav>
      )}

      {/* ============ CYBERTRON HUD — bottom-left tactical panels (home only, hidden on phones) ============ */}
      {gate === 'gone' && !active && !subPage && homePhase === 'hero' && (
        <div className="hud-flat fixed left-2.5 sm:left-5 bottom-2.5 sm:bottom-5 z-40 pointer-events-none hidden xl:flex flex-col gap-2 sm:gap-2.5 w-[min(60vw,270px)]">
          {/* SECTOR COORDINATES */}
          <div className="hud-panel-in relative overflow-hidden rounded-lg border border-cyan-400/30 bg-slate-950/80 px-3.5 py-2 sm:px-4 sm:py-2.5">
            <HudCorners />
            <div className="hud-scan pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-cyan-300/20 to-transparent" />
            <div className="flex items-center gap-1.5 text-[9px] font-mono tracking-[0.28em] text-cyan-300/80 uppercase">
              <Radio className="w-3 h-3" /> Sector Coordinates
            </div>
            <div className="mt-1 font-mono text-sm sm:text-base font-bold text-cyan-100 tracking-wide">
              11.0782° N, 77.1386° E
            </div>
            <div className="mt-0.5 text-[8px] font-mono tracking-[0.22em] text-slate-500 uppercase">KPRIET · Coimbatore</div>
          </div>
          {/* EVENT DATES (Feb 5 – 6, 2027) */}
          <div className="hud-panel-in relative overflow-hidden rounded-lg border border-amber-400/30 bg-slate-950/80 px-3.5 py-2 sm:px-4 sm:py-2.5" style={{ animationDelay: '.12s' }}>
            <HudCorners accent="amber" />
            <div className="hud-scan pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-amber-300/20 to-transparent" />
            <div className="flex items-center gap-1.5 text-[9px] font-mono tracking-[0.28em] text-amber-300/80 uppercase">
              <Calendar className="w-3 h-3" /> Event Dates
            </div>
            <div className="mt-1 flex items-center gap-2.5 font-mono font-bold text-amber-100">
              <span className="text-lg sm:text-xl">FEB 5</span>
              <span className="text-slate-600">—</span>
              <span className="text-lg sm:text-xl">FEB 6, 2027</span>
            </div>
            <div className="mt-0.5 text-[8px] font-mono tracking-[0.22em] text-slate-500 uppercase">Friday &amp; Saturday</div>
          </div>
        </div>
      )}

      {/* ============ Partner logos — bottom-right (home only) ============ */}
      {gate === 'gone' && !active && !subPage && homePhase === 'hero' && (
        <div
          className="hud-flat hud-panel-in fixed right-3 sm:right-8 lg:right-44 bottom-2 sm:bottom-4 z-40 pointer-events-none hidden xl:flex flex-col items-center"
          style={{ perspective: '900px' }}
        >
          <div className="flex flex-col items-center" style={{ transform: 'rotateY(-14deg)', transformOrigin: 'right center' }}>
            {/* sign board */}
            <div className="relative rounded-md border border-slate-500/40 bg-gradient-to-b from-slate-800/95 via-slate-900/95 to-slate-950/95 px-2 sm:px-5 pt-2 pb-2.5 sm:pt-3 sm:pb-3.5 shadow-[0_18px_40px_rgba(0,0,0,0.65),0_0_28px_rgba(80,200,255,0.18)]">
              <HudCorners />
              <div className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-cyan-300/80 shadow-[0_0_12px_rgba(80,200,255,0.9)]" />
              <div className="hud-scan pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-cyan-300/15 to-transparent" />
              <div className="text-center text-[7px] sm:text-[9px] font-mono tracking-[0.4em] text-cyan-200/80 uppercase">Presented By</div>
              <div className="mt-1.5 sm:mt-2 flex items-center gap-1.5 sm:gap-4">
                <img src={BASE + 'assets/acmw.png'} alt="ACM-W" decoding="async" className="h-5 sm:h-11 w-auto object-contain" />
                <div className="w-px self-stretch bg-gradient-to-b from-transparent via-slate-400/50 to-transparent" />
                <img src={BASE + 'assets/nexora.png'} alt="NEXORA" decoding="async" className="h-6 sm:h-12 w-auto object-contain" />
              </div>
            </div>
            {/* stand posts */}
            <div className="flex w-[62%] justify-between">
              <div className="w-1 sm:w-1.5 h-6 sm:h-10 bg-gradient-to-r from-slate-500 via-slate-300 to-slate-600" />
              <div className="w-1 sm:w-1.5 h-6 sm:h-10 bg-gradient-to-r from-slate-500 via-slate-300 to-slate-600" />
            </div>
            {/* base foot + floor glow */}
            <div className="relative w-[78%] h-1.5 sm:h-2 rounded-sm bg-gradient-to-b from-slate-400 to-slate-700 shadow-[0_0_14px_rgba(80,200,255,0.35)]">
              <div className="absolute -inset-x-4 top-1 h-4 rounded-[50%] bg-cyan-400/20 blur-md" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
