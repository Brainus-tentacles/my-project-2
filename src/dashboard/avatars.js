/**
 * Minimal black-and-white line art avatars for Messenger.
 * - Field team: animals
 * - CAD team: plants
 *
 * All icons share a 48x48 viewBox, fill="none", single-weight stroke,
 * round caps/joins, and pure monochrome line art.
 */

export const AVATAR_ROLES = Object.freeze({
  FIELD: 'field',
  CAD: 'cad'
});

export const ANIMAL_AVATARS = Object.freeze([
  {
    id: 'animal-fox',
    label: 'Fox',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M11 22 L13 10 L21 18 H27 L35 10 L37 22 C37 29 30 35 24 38 C18 35 11 29 11 22 Z"/>
        <path d="M14 21 L24 30 L34 21" opacity="0.45"/>
        <circle cx="19" cy="24" r="1.1" fill="currentColor" stroke="none"/>
        <circle cx="29" cy="24" r="1.1" fill="currentColor" stroke="none"/>
        <circle cx="24" cy="36.5" r="1.5" fill="currentColor" stroke="none"/>
      </svg>
    `
  },
  {
    id: 'animal-owl',
    label: 'Owl',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M15 14 C15 11 19 10 24 10 C29 10 33 11 33 14 L35 27 C35 34 30 38 24 38 C18 38 13 34 13 27 Z"/>
        <path d="M15 14 L12 10"/>
        <path d="M33 14 L36 10"/>
        <circle cx="19.5" cy="20" r="3.6"/>
        <circle cx="28.5" cy="20" r="3.6"/>
        <circle cx="19.5" cy="20" r="1" fill="currentColor" stroke="none"/>
        <circle cx="28.5" cy="20" r="1" fill="currentColor" stroke="none"/>
        <path d="M22.5 23 L24 26 L25.5 23"/>
        <path d="M17 31 C20 29 28 29 31 31" opacity="0.5"/>
      </svg>
    `
  },
  {
    id: 'animal-bear',
    label: 'Bear',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="13.5" cy="14" r="4.2"/>
        <circle cx="34.5" cy="14" r="4.2"/>
        <circle cx="24" cy="25" r="13" fill="#FFFFFF" stroke="currentColor"/>
        <circle cx="19" cy="22.5" r="1.1" fill="currentColor" stroke="none"/>
        <circle cx="29" cy="22.5" r="1.1" fill="currentColor" stroke="none"/>
        <ellipse cx="24" cy="29" rx="5.2" ry="4"/>
        <path d="M22.6 27.5 H25.4 L24 29.2 Z" fill="currentColor" stroke="none"/>
        <path d="M24 29.2 V31"/>
      </svg>
    `
  },
  {
    id: 'animal-deer',
    label: 'Deer',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M18 19 L14 11 M16 15 L11 13 M15 12.5 L17 9"/>
        <path d="M30 19 L34 11 M32 15 L37 13 M33 12.5 L31 9"/>
        <path d="M16 21 C11 20 10 23 14 25"/>
        <path d="M32 21 C37 20 38 23 34 25"/>
        <path d="M16 22 C16 18 20 17 24 17 C28 17 32 18 32 22 L29 33 C28 36 26.2 38 24 38 C21.8 38 20 36 19 33 Z"/>
        <circle cx="20.2" cy="26" r="1.1" fill="currentColor" stroke="none"/>
        <circle cx="27.8" cy="26" r="1.1" fill="currentColor" stroke="none"/>
        <path d="M22.5 34.2 H25.5"/>
      </svg>
    `
  },
  {
    id: 'animal-hare',
    label: 'Hare',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M19.5 22 C16.5 14 16 8.5 18.5 8 C21 7.5 22.5 13 22 21"/>
        <path d="M28.5 22 C31.5 14 32 8.5 29.5 8 C27 7.5 25.5 13 26 21"/>
        <ellipse cx="24" cy="29.5" rx="9.5" ry="8.5"/>
        <circle cx="20.5" cy="28" r="1.1" fill="currentColor" stroke="none"/>
        <circle cx="27.5" cy="28" r="1.1" fill="currentColor" stroke="none"/>
        <path d="M22.8 31.8 L24 33 L25.2 31.8"/>
        <path d="M24 33 V34.8"/>
      </svg>
    `
  },
  {
    id: 'animal-hawk',
    label: 'Hawk',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M8 22 C14 14 20 15 24 22 C28 15 34 14 40 22"/>
        <path d="M13 23 C17 20 21 22 24 27 C27 22 31 20 35 23"/>
        <path d="M21 28 C21 25 27 25 27 28 L24 36 Z"/>
        <path d="M18 39 L24 36 L30 39" opacity="0.55"/>
      </svg>
    `
  },
  {
    id: 'animal-turtle',
    label: 'Turtle',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 29 C12 20 17.5 16 24 16 C30.5 16 36 20 36 29 Z"/>
        <path d="M18 29 L21 22 H27 L30 29" opacity="0.55"/>
        <path d="M24 16 V22" opacity="0.55"/>
        <path d="M36 27 C39 26 41 27 41 29 C41 31 39 32 36 31"/>
        <path d="M16 29 V33 M32 29 V33"/>
        <path d="M10 30 H12"/>
        <circle cx="38.5" cy="28.3" r="0.85" fill="currentColor" stroke="none"/>
      </svg>
    `
  },
  {
    id: 'animal-heron',
    label: 'Heron',
    role: 'field',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M19 38 C19 31 24 28 24 22 C24 17 20 16 20 13 C20 10.8 22 9.5 24.5 9.8 C27 10 28 11.8 28 13.5"/>
        <path d="M28 12.5 L39 14 L27.5 15"/>
        <path d="M20.5 10.5 L14 8.5"/>
        <circle cx="25.2" cy="12.5" r="0.95" fill="currentColor" stroke="none"/>
        <path d="M16 38 H28" opacity="0.45"/>
      </svg>
    `
  }
]);

export const PLANT_AVATARS = Object.freeze([
  {
    id: 'plant-fern',
    label: 'Fern',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M20 39 C20 29 22 19 29 10"/>
        <path d="M21 32 L15 29 M21 32 L27 31"/>
        <path d="M22 26 L16 22 M22 26 L29 25"/>
        <path d="M24 20 L19 16 M24 20 L31 19"/>
        <path d="M26.5 14.5 L23 11.5 M26.5 14.5 L32 14"/>
      </svg>
    `
  },
  {
    id: 'plant-monstera',
    label: 'Monstera',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M24 39 V19"/>
        <path d="M24 32 C16 32 12 26 14 19 C15.5 13.5 20 10 24 9 C28 10 32.5 13.5 34 19 C36 26 32 32 24 32 Z"/>
        <path d="M14 21 H20"/>
        <path d="M15.5 26.5 H20.5"/>
        <path d="M34 21 H28"/>
        <path d="M32.5 26.5 H27.5"/>
      </svg>
    `
  },
  {
    id: 'plant-tulip',
    label: 'Tulip',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M24 24 V39"/>
        <path d="M24 34 C19 34 15 30 14 25 C19 25.5 22.5 29 24 34 Z"/>
        <path d="M24 34 C29 34 33 30 34 25 C29 25.5 25.5 29 24 34 Z"/>
        <path d="M17 14 C17 20 20 24 24 24 C28 24 31 20 31 14 L27.5 17 L24 11 L20.5 17 Z"/>
      </svg>
    `
  },
  {
    id: 'plant-cactus',
    label: 'Cactus',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M16 39 H32"/>
        <path d="M21 39 V15 C21 12.2 22.3 10.5 24 10.5 C25.7 10.5 27 12.2 27 15 V39"/>
        <path d="M21 27 H17.5 C15.8 27 15 25.8 15 24 V19"/>
        <path d="M27 23 H30.5 C32.2 23 33 21.8 33 20 V16"/>
        <path d="M24 15 V35" opacity="0.4"/>
      </svg>
    `
  },
  {
    id: 'plant-pine',
    label: 'Pine',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M24 33 V39"/>
        <path d="M18 39 H30"/>
        <path d="M24 9 L16 20 H32 Z"/>
        <path d="M19 20 L14 27 H34 L29 20"/>
        <path d="M17 27 L12 33 H36 L31 27"/>
      </svg>
    `
  },
  {
    id: 'plant-ginkgo',
    label: 'Ginkgo',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M24 39 V26"/>
        <path d="M24 26 L10.5 19 C13 11 19 9 23.2 10.5 L24 16 L24.8 10.5 C29 9 35 11 37.5 19 Z"/>
        <path d="M24 26 L17 15" opacity="0.45"/>
        <path d="M24 26 L31 15" opacity="0.45"/>
      </svg>
    `
  },
  {
    id: 'plant-sprout',
    label: 'Sprout',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14 37 H34"/>
        <path d="M24 37 V23"/>
        <path d="M24 23 C24 17 19 13 13 13 C13 19 18 23 24 23 Z"/>
        <path d="M24 23 C24 17 29 13 35 13 C35 19 30 23 24 23 Z"/>
      </svg>
    `
  },
  {
    id: 'plant-olive',
    label: 'Olive',
    role: 'cad',
    svg: `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 37 C18 27 26 19 36 11"/>
        <ellipse cx="18" cy="24" rx="2.4" ry="5.5" transform="rotate(-38 18 24)"/>
        <ellipse cx="26" cy="17" rx="2.2" ry="5" transform="rotate(-40 26 17)"/>
        <ellipse cx="25" cy="29" rx="2.4" ry="5.5" transform="rotate(42 25 29)"/>
        <ellipse cx="32" cy="22" rx="2.2" ry="5" transform="rotate(40 32 22)"/>
      </svg>
    `
  }
]);

export const ALL_AVATARS = Object.freeze([...ANIMAL_AVATARS, ...PLANT_AVATARS]);

const AVATAR_BY_ID = new Map(ALL_AVATARS.map((a) => [a.id, a]));

export function getAvatarsForRole(role) {
  if (role === AVATAR_ROLES.CAD) return PLANT_AVATARS;
  return ANIMAL_AVATARS;
}

export function getAvatarById(avatarId) {
  if (!avatarId) return null;
  return AVATAR_BY_ID.get(String(avatarId)) || null;
}

export function isValidAvatarForRole(role, avatarId) {
  if (role !== AVATAR_ROLES.FIELD && role !== AVATAR_ROLES.CAD) return false;
  const avatar = getAvatarById(avatarId);
  return Boolean(avatar && avatar.role === role);
}

export function inferRoleFromText(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return null;
  if (/\b(cad|office|drafter|drafting|pls|engineer|tech\s*office)\b/.test(s)) {
    return AVATAR_ROLES.CAD;
  }
  if (/\b(field|crew|chief|survey|rodman|party|instrument)\b/.test(s)) {
    return AVATAR_ROLES.FIELD;
  }
  return null;
}

export function renderAvatarSvg(avatarId) {
  const avatar = getAvatarById(avatarId);
  return avatar ? avatar.svg : '';
}
