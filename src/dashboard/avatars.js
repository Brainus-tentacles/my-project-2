/**
 * Minimal black-and-white line art avatars for Messenger.
 * - Field team: 32 animals
 * - CAD team: 32 plants
 *
 * All icons share a 48x48 viewBox, fill="none", single-weight stroke,
 * round caps/joins, and pure monochrome line art.
 */

export const AVATAR_ROLES = Object.freeze({
  FIELD: 'field',
  CAD: 'cad'
});

const svgWrap = (inner) => `
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        ${inner.trim()}
      </svg>
    `;

export const ANIMAL_AVATARS = Object.freeze([
  // 1-8 (original set)
  {
    id: 'animal-fox',
    label: 'Fox',
    role: 'field',
    svg: svgWrap(`
      <path d="M11 22 L13 10 L21 18 H27 L35 10 L37 22 C37 29 30 35 24 38 C18 35 11 29 11 22 Z"/>
      <path d="M14 21 L24 30 L34 21" opacity="0.45"/>
      <circle cx="19" cy="24" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="29" cy="24" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="24" cy="36.5" r="1.5" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-owl',
    label: 'Owl',
    role: 'field',
    svg: svgWrap(`
      <path d="M15 14 C15 11 19 10 24 10 C29 10 33 11 33 14 L35 27 C35 34 30 38 24 38 C18 38 13 34 13 27 Z"/>
      <path d="M15 14 L12 10"/>
      <path d="M33 14 L36 10"/>
      <circle cx="19.5" cy="20" r="3.6"/>
      <circle cx="28.5" cy="20" r="3.6"/>
      <circle cx="19.5" cy="20" r="1" fill="currentColor" stroke="none"/>
      <circle cx="28.5" cy="20" r="1" fill="currentColor" stroke="none"/>
      <path d="M22.5 23 L24 26 L25.5 23"/>
      <path d="M17 31 C20 29 28 29 31 31" opacity="0.5"/>
    `)
  },
  {
    id: 'animal-bear',
    label: 'Bear',
    role: 'field',
    svg: svgWrap(`
      <circle cx="13.5" cy="14" r="4.2"/>
      <circle cx="34.5" cy="14" r="4.2"/>
      <circle cx="24" cy="25" r="13" fill="#FFFFFF" stroke="currentColor"/>
      <circle cx="19" cy="22.5" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="29" cy="22.5" r="1.1" fill="currentColor" stroke="none"/>
      <ellipse cx="24" cy="29" rx="5.2" ry="4"/>
      <path d="M22.6 27.5 H25.4 L24 29.2 Z" fill="currentColor" stroke="none"/>
      <path d="M24 29.2 V31"/>
    `)
  },
  {
    id: 'animal-deer',
    label: 'Deer',
    role: 'field',
    svg: svgWrap(`
      <path d="M18 19 L14 11 M16 15 L11 13 M15 12.5 L17 9"/>
      <path d="M30 19 L34 11 M32 15 L37 13 M33 12.5 L31 9"/>
      <path d="M16 21 C11 20 10 23 14 25"/>
      <path d="M32 21 C37 20 38 23 34 25"/>
      <path d="M16 22 C16 18 20 17 24 17 C28 17 32 18 32 22 L29 33 C28 36 26.2 38 24 38 C21.8 38 20 36 19 33 Z"/>
      <circle cx="20.2" cy="26" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="27.8" cy="26" r="1.1" fill="currentColor" stroke="none"/>
      <path d="M22.5 34.2 H25.5"/>
    `)
  },
  {
    id: 'animal-hare',
    label: 'Hare',
    role: 'field',
    svg: svgWrap(`
      <path d="M19.5 22 C16.5 14 16 8.5 18.5 8 C21 7.5 22.5 13 22 21"/>
      <path d="M28.5 22 C31.5 14 32 8.5 29.5 8 C27 7.5 25.5 13 26 21"/>
      <ellipse cx="24" cy="29.5" rx="9.5" ry="8.5"/>
      <circle cx="20.5" cy="28" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="27.5" cy="28" r="1.1" fill="currentColor" stroke="none"/>
      <path d="M22.8 31.8 L24 33 L25.2 31.8"/>
      <path d="M24 33 V34.8"/>
    `)
  },
  {
    id: 'animal-hawk',
    label: 'Hawk',
    role: 'field',
    svg: svgWrap(`
      <path d="M8 22 C14 14 20 15 24 22 C28 15 34 14 40 22"/>
      <path d="M13 23 C17 20 21 22 24 27 C27 22 31 20 35 23"/>
      <path d="M21 28 C21 25 27 25 27 28 L24 36 Z"/>
      <path d="M18 39 L24 36 L30 39" opacity="0.55"/>
    `)
  },
  {
    id: 'animal-turtle',
    label: 'Turtle',
    role: 'field',
    svg: svgWrap(`
      <path d="M12 29 C12 20 17.5 16 24 16 C30.5 16 36 20 36 29 Z"/>
      <path d="M18 29 L21 22 H27 L30 29" opacity="0.55"/>
      <path d="M24 16 V22" opacity="0.55"/>
      <path d="M36 27 C39 26 41 27 41 29 C41 31 39 32 36 31"/>
      <path d="M16 29 V33 M32 29 V33"/>
      <path d="M10 30 H12"/>
      <circle cx="38.5" cy="28.3" r="0.85" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-heron',
    label: 'Heron',
    role: 'field',
    svg: svgWrap(`
      <path d="M19 38 C19 31 24 28 24 22 C24 17 20 16 20 13 C20 10.8 22 9.5 24.5 9.8 C27 10 28 11.8 28 13.5"/>
      <path d="M28 12.5 L39 14 L27.5 15"/>
      <path d="M20.5 10.5 L14 8.5"/>
      <circle cx="25.2" cy="12.5" r="0.95" fill="currentColor" stroke="none"/>
      <path d="M16 38 H28" opacity="0.45"/>
    `)
  },

  // 9-32 (expanded Field animal set)
  {
    id: 'animal-wolf',
    label: 'Wolf',
    role: 'field',
    svg: svgWrap(`
      <path d="M14 19 L14.5 9.5 L21 16.5 H27 L33.5 9.5 L34 19 L37 25 L31 31 L24 38 L17 31 L11 25 Z"/>
      <path d="M24 21 V30" opacity="0.4"/>
      <circle cx="19" cy="23.5" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="29" cy="23.5" r="1.1" fill="currentColor" stroke="none"/>
      <path d="M22.2 31.5 H25.8 L24 33.8 Z" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-cat',
    label: 'Cat',
    role: 'field',
    svg: svgWrap(`
      <path d="M13 21 L14 11 L20.5 16.5 C22.8 15.8 25.2 15.8 27.5 16.5 L34 11 L35 21 C35.5 29 31 36 24 36 C17 36 12.5 29 13 21 Z"/>
      <circle cx="19.5" cy="24" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="28.5" cy="24" r="1.1" fill="currentColor" stroke="none"/>
      <path d="M22.8 27.5 L24 29 L25.2 27.5"/>
      <path d="M9 26 H14.5 M9 29.5 H14.5 M33.5 26 H39 M33.5 29.5 H39" opacity="0.5"/>
    `)
  },
  {
    id: 'animal-dog',
    label: 'Dog',
    role: 'field',
    svg: svgWrap(`
      <path d="M16 17 C11 16 9 23 11 28 C12.5 31 15 29 15.5 25"/>
      <path d="M32 17 C37 16 39 23 37 28 C35.5 31 33 29 32.5 25"/>
      <path d="M15.5 20 C15.5 14 19.5 12 24 12 C28.5 12 32.5 14 32.5 20 L31.5 29 C31 34 27.8 37 24 37 C20.2 37 17 34 16.5 29 Z"/>
      <circle cx="20" cy="22.5" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="28" cy="22.5" r="1.1" fill="currentColor" stroke="none"/>
      <ellipse cx="24" cy="28" rx="2.4" ry="1.6" fill="currentColor" stroke="none"/>
      <path d="M24 29.6 V32 C22.5 32.8 21.5 32.2 21 31.5 M24 32 C25.5 32.8 26.5 32.2 27 31.5"/>
    `)
  },
  {
    id: 'animal-otter',
    label: 'Otter',
    role: 'field',
    svg: svgWrap(`
      <circle cx="13" cy="20" r="2.6"/>
      <circle cx="35" cy="20" r="2.6"/>
      <ellipse cx="24" cy="26" rx="12" ry="10" fill="#FFFFFF" stroke="currentColor"/>
      <circle cx="19" cy="23.5" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="29" cy="23.5" r="1.1" fill="currentColor" stroke="none"/>
      <ellipse cx="24" cy="27.5" rx="2.4" ry="1.5" fill="currentColor" stroke="none"/>
      <path d="M20.5 30.8 C22 32 23.2 31.5 24 30 C24.8 31.5 26 32 27.5 30.8"/>
      <path d="M11 28 L16 28.5 M11.5 31 L16 30.2 M37 28 L32 28.5 M36.5 31 L32 30.2" opacity="0.45"/>
    `)
  },
  {
    id: 'animal-beaver',
    label: 'Beaver',
    role: 'field',
    svg: svgWrap(`
      <circle cx="15" cy="15.5" r="2.5"/>
      <circle cx="33" cy="15.5" r="2.5"/>
      <ellipse cx="24" cy="24.5" rx="11.5" ry="10" fill="#FFFFFF" stroke="currentColor"/>
      <circle cx="19.5" cy="21.5" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="28.5" cy="21.5" r="1.1" fill="currentColor" stroke="none"/>
      <path d="M22.2 25.5 H25.8 L24 27.2 Z" fill="currentColor" stroke="none"/>
      <rect x="21.2" y="29" width="2.8" height="4.2" rx="0.6"/>
      <rect x="24" y="29" width="2.8" height="4.2" rx="0.6"/>
    `)
  },
  {
    id: 'animal-raccoon',
    label: 'Raccoon',
    role: 'field',
    svg: svgWrap(`
      <path d="M12 22 L13 12 L20 16.5 H28 L35 12 L36 22 C36 29 30.5 35.5 24 37 C17.5 35.5 12 29 12 22 Z"/>
      <path d="M12.5 22.5 C16 20 20 20.5 22 24 C20 27 16 27 12.5 24.5" opacity="0.65"/>
      <path d="M35.5 22.5 C32 20 28 20.5 26 24 C28 27 32 27 35.5 24.5" opacity="0.65"/>
      <circle cx="18" cy="23.5" r="1.15" fill="currentColor" stroke="none"/>
      <circle cx="30" cy="23.5" r="1.15" fill="currentColor" stroke="none"/>
      <circle cx="24" cy="32.5" r="1.6" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-squirrel',
    label: 'Squirrel',
    role: 'field',
    svg: svgWrap(`
      <path d="M24 34 C32 34 38 28 38 20 C38 14 34 11 30 12.5 C27 13.5 27.5 17 30 18.5 C28 23 26 27 24 29"/>
      <path d="M24 34 H16 C15 29 17 24 21 22 C19.5 19 18 16 15.5 16.5 C13 17 12 20.5 13 23.5"/>
      <path d="M15.5 16.5 L15 12.5 L18.5 15"/>
      <circle cx="15.5" cy="19.5" r="0.95" fill="currentColor" stroke="none"/>
      <path d="M12 34 H32" opacity="0.4"/>
    `)
  },
  {
    id: 'animal-hedgehog',
    label: 'Hedgehog',
    role: 'field',
    svg: svgWrap(`
      <path d="M11 31 C11 21 17 15 25 15 C30 15 33 17.5 34.5 21.5 L39 27.5 L33 31 Z"/>
      <path d="M16 19 L14 14 M21 16 L20.5 11 M26.5 15.5 L28 11 M31 17.5 L34 14"/>
      <path d="M14 31 V34 M27 31 V34"/>
      <circle cx="33.2" cy="25" r="1" fill="currentColor" stroke="none"/>
      <circle cx="39" cy="27.5" r="1.2" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-bat',
    label: 'Bat',
    role: 'field',
    svg: svgWrap(`
      <path d="M20 20 L21 14 L24 17 L27 14 L28 20"/>
      <path d="M20 20 C16 16 11 16 7 20 C9 23 11 25 11 28 C14 25.5 17 26.5 19 29 C21 27 22.5 28 24 31 C25.5 28 27 27 29 29 C31 26.5 34 25.5 37 28 C37 25 39 23 41 20 C37 16 32 16 28 20"/>
      <circle cx="22.4" cy="21" r="0.85" fill="currentColor" stroke="none"/>
      <circle cx="25.6" cy="21" r="0.85" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-swan',
    label: 'Swan',
    role: 'field',
    svg: svgWrap(`
      <path d="M11 29 C11 23 16 22 22 24 C27 26 30 22 30 16 C30 12 27.5 10 25 10.5 C23 11 22.5 13 24 14"/>
      <path d="M30 13.5 L35 15 L30 16.5"/>
      <path d="M11 29 C14 34 26 34 31 29"/>
      <path d="M14 27 C18 25 22 26 25 29" opacity="0.5"/>
      <path d="M9 36 H39" opacity="0.45"/>
    `)
  },
  {
    id: 'animal-duck',
    label: 'Duck',
    role: 'field',
    svg: svgWrap(`
      <path d="M11 27 C13 23 18 24 22 24 C25 24 26 21 25.5 18 C25 14 27.5 11.5 31 12 C34 12.5 35.5 15 35 18 C34.5 21 32 23 32 26 C32 31 27 34 20 34 C14 34 10 31.5 11 27 Z"/>
      <path d="M35 16.5 L40.5 18 L34.8 19.5"/>
      <circle cx="31.2" cy="15.5" r="0.95" fill="currentColor" stroke="none"/>
      <path d="M17 28 C20 27 23 27.5 25 29.5" opacity="0.5"/>
      <path d="M10 37 H38" opacity="0.4"/>
    `)
  },
  {
    id: 'animal-crow',
    label: 'Crow',
    role: 'field',
    svg: svgWrap(`
      <path d="M13 33 L21 20 C22.5 14 26 11.5 30 12.5 C32.5 13 34 15 33.5 18 L31 25 C29 31 23 33.5 17 33 Z"/>
      <path d="M33.5 15.5 L40 17.5 L33 19"/>
      <circle cx="29.8" cy="15.5" r="0.95" fill="currentColor" stroke="none"/>
      <path d="M22 33 V38 M26 32.5 V38"/>
      <path d="M14 38 H34" opacity="0.4"/>
    `)
  },
  {
    id: 'animal-crane',
    label: 'Crane',
    role: 'field',
    svg: svgWrap(`
      <path d="M14 24 L24 18 L36 10 L28 24 L37 31 L24 27 L12 36 Z"/>
      <path d="M24 18 L24 27" opacity="0.5"/>
      <path d="M14 24 L8 22.5 L14.5 26"/>
    `)
  },
  {
    id: 'animal-pelican',
    label: 'Pelican',
    role: 'field',
    svg: svgWrap(`
      <path d="M12 29 C12 23 17 21 22 21 C24 17 23 12 26 11 C28.5 10.2 30.5 12 30 15"/>
      <path d="M30 13.5 L41 14 C40 20 35 23 28.5 21.5"/>
      <path d="M12 29 C15 34 25 34 29 29 C29 26 27 23 25 22"/>
      <circle cx="27.2" cy="13.5" r="0.95" fill="currentColor" stroke="none"/>
      <path d="M10 37 H38" opacity="0.4"/>
    `)
  },
  {
    id: 'animal-fish',
    label: 'Fish',
    role: 'field',
    svg: svgWrap(`
      <path d="M9 24 C14 15 26 14 34 24 C26 34 14 33 9 24 Z"/>
      <path d="M34 24 L41 17 V31 Z"/>
      <path d="M17 17.5 C19.5 21 19.5 27 17 30.5" opacity="0.5"/>
      <circle cx="14.2" cy="22.8" r="1.1" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-whale',
    label: 'Whale',
    role: 'field',
    svg: svgWrap(`
      <path d="M10 27 C10 19 17 16 25 16 C31 16 34 20 34 25 C34 28 31 31 27 31 H15 C11.5 31 10 29.2 10 27 Z"/>
      <path d="M34 25 C36 22 39 18 41 19 C39.5 22 38.5 24 41 26 C38 27 36 26.5 34 25"/>
      <path d="M23 16 V11 M23 11 C21.5 9.5 19.5 9.5 18.5 11 M23 11 C24.5 9.5 26.5 9.5 27.5 11" opacity="0.6"/>
      <circle cx="15.5" cy="25.5" r="1" fill="currentColor" stroke="none"/>
      <path d="M11 36 H37" opacity="0.4"/>
    `)
  },
  {
    id: 'animal-dolphin',
    label: 'Dolphin',
    role: 'field',
    svg: svgWrap(`
      <path d="M12 31 C11 22 18 14 27 14 C32 14 35 16.5 36.5 19.5 L40 20.5 L35.5 22.5 C32 20 26 20 21 25 C18 28 17 31.5 16 34"/>
      <path d="M23 14.5 L21 10.5 L26.5 14"/>
      <path d="M16 34 L12 37 M16 34 L20 36.5"/>
      <circle cx="32.2" cy="18.2" r="0.95" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-octopus',
    label: 'Octopus',
    role: 'field',
    svg: svgWrap(`
      <path d="M16 23 C16 14.5 19.5 11 24 11 C28.5 11 32 14.5 32 23"/>
      <path d="M16 23 C12 24 11 29 13 33 C14 35 12 37 10 36"/>
      <path d="M20 23.5 C19 28 17 32 18.5 36"/>
      <path d="M24 24 V36.5"/>
      <path d="M28 23.5 C29 28 31 32 29.5 36"/>
      <path d="M32 23 C36 24 37 29 35 33 C34 35 36 37 38 36"/>
      <circle cx="20.5" cy="20" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="27.5" cy="20" r="1.1" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-crab',
    label: 'Crab',
    role: 'field',
    svg: svgWrap(`
      <ellipse cx="24" cy="26.5" rx="9" ry="6.2"/>
      <path d="M17 22 C13 19 11 16 12.5 13 C14.5 13.5 15.5 15.5 16 17 C16.5 15 17.5 13.5 19 14"/>
      <path d="M31 22 C35 19 37 16 35.5 13 C33.5 13.5 32.5 15.5 32 17 C31.5 15 30.5 13.5 29 14"/>
      <path d="M15 26 H10 L8.5 29 M16 29.5 L11 32 L10 35"/>
      <path d="M33 26 H38 L39.5 29 M32 29.5 L37 32 L38 35"/>
      <path d="M21 20.5 V18 M27 20.5 V18"/>
      <circle cx="21" cy="17.2" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="27" cy="17.2" r="0.9" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-snail',
    label: 'Snail',
    role: 'field',
    svg: svgWrap(`
      <path d="M10 33 H35 C37.5 33 39 31.5 39 29.5 C39 27.5 37 26.5 34.5 27 L31 28"/>
      <circle cx="21.5" cy="24.5" r="8.5"/>
      <path d="M21.5 24.5 C21.5 22.8 23.2 22 24.5 23 C26 24.2 25.5 27 23.2 28 C20 29.2 17.5 26.5 18 23 C18.5 19.5 22 18 25 19.5"/>
      <path d="M35.5 26.8 L37.5 19 M37.5 27.2 L41 21"/>
      <circle cx="37.5" cy="18.6" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="41.2" cy="20.6" r="0.9" fill="currentColor" stroke="none"/>
    `)
  },
  {
    id: 'animal-frog',
    label: 'Frog',
    role: 'field',
    svg: svgWrap(`
      <circle cx="16.5" cy="17.5" r="4"/>
      <circle cx="31.5" cy="17.5" r="4"/>
      <circle cx="16.5" cy="17.5" r="1.1" fill="currentColor" stroke="none"/>
      <circle cx="31.5" cy="17.5" r="1.1" fill="currentColor" stroke="none"/>
      <path d="M12.5 20 C9.5 24 9.5 30 14 33 C18 35.5 30 35.5 34 33 C38.5 30 38.5 24 35.5 20"/>
      <path d="M14 27 C19 30.5 29 30.5 34 27"/>
      <path d="M21 24.5 H21.2 M26.8 24.5 H27"/>
    `)
  },
  {
    id: 'animal-butterfly',
    label: 'Butterfly',
    role: 'field',
    svg: svgWrap(`
      <path d="M24 17 V35"/>
      <path d="M24 17 C22 13 20 11.5 18 11.5 M24 17 C26 13 28 11.5 30 11.5"/>
      <path d="M24 22 C17 13 8.5 13.5 10.5 22 C11.5 26 16.5 26.5 24 25"/>
      <path d="M24 22 C31 13 39.5 13.5 37.5 22 C36.5 26 31.5 26.5 24 25"/>
      <path d="M24 25.5 C16.5 27 12.5 32.5 16 36 C19 38.5 23 34 24 29"/>
      <path d="M24 25.5 C31.5 27 35.5 32.5 32 36 C29 38.5 25 34 24 29"/>
    `)
  },
  {
    id: 'animal-bee',
    label: 'Bee',
    role: 'field',
    svg: svgWrap(`
      <ellipse cx="24" cy="27" rx="7" ry="9.5"/>
      <path d="M17.5 24 H30.5 M17.2 28 H30.8 M19 32 H29"/>
      <path d="M20 20 C12 13 9 18 16.5 22.5"/>
      <path d="M28 20 C36 13 39 18 31.5 22.5"/>
      <path d="M21 17.5 L18.5 13 M27 17.5 L29.5 13"/>
      <path d="M24 36.5 V39.5"/>
    `)
  },
  {
    id: 'animal-dragonfly',
    label: 'Dragonfly',
    role: 'field',
    svg: svgWrap(`
      <path d="M24 12 V39"/>
      <circle cx="24" cy="14" r="2.2"/>
      <path d="M24 19 C15 15 8 15.5 9 18.5 C10 21 17 21 24 20.5"/>
      <path d="M24 19 C33 15 40 15.5 39 18.5 C38 21 31 21 24 20.5"/>
      <path d="M24 22.5 C16 22 10 24.5 12 27 C14 28.5 19.5 25.5 24 23.8"/>
      <path d="M24 22.5 C32 22 38 24.5 36 27 C34 28.5 28.5 25.5 24 23.8"/>
    `)
  }
]);

export const PLANT_AVATARS = Object.freeze([
  // 1-8 (original set)
  {
    id: 'plant-fern',
    label: 'Fern',
    role: 'cad',
    svg: svgWrap(`
      <path d="M20 39 C20 29 22 19 29 10"/>
      <path d="M21 32 L15 29 M21 32 L27 31"/>
      <path d="M22 26 L16 22 M22 26 L29 25"/>
      <path d="M24 20 L19 16 M24 20 L31 19"/>
      <path d="M26.5 14.5 L23 11.5 M26.5 14.5 L32 14"/>
    `)
  },
  {
    id: 'plant-monstera',
    label: 'Monstera',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V19"/>
      <path d="M24 32 C16 32 12 26 14 19 C15.5 13.5 20 10 24 9 C28 10 32.5 13.5 34 19 C36 26 32 32 24 32 Z"/>
      <path d="M14 21 H20"/>
      <path d="M15.5 26.5 H20.5"/>
      <path d="M34 21 H28"/>
      <path d="M32.5 26.5 H27.5"/>
    `)
  },
  {
    id: 'plant-tulip',
    label: 'Tulip',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 24 V39"/>
      <path d="M24 34 C19 34 15 30 14 25 C19 25.5 22.5 29 24 34 Z"/>
      <path d="M24 34 C29 34 33 30 34 25 C29 25.5 25.5 29 24 34 Z"/>
      <path d="M17 14 C17 20 20 24 24 24 C28 24 31 20 31 14 L27.5 17 L24 11 L20.5 17 Z"/>
    `)
  },
  {
    id: 'plant-cactus',
    label: 'Cactus',
    role: 'cad',
    svg: svgWrap(`
      <path d="M16 39 H32"/>
      <path d="M21 39 V15 C21 12.2 22.3 10.5 24 10.5 C25.7 10.5 27 12.2 27 15 V39"/>
      <path d="M21 27 H17.5 C15.8 27 15 25.8 15 24 V19"/>
      <path d="M27 23 H30.5 C32.2 23 33 21.8 33 20 V16"/>
      <path d="M24 15 V35" opacity="0.4"/>
    `)
  },
  {
    id: 'plant-pine',
    label: 'Pine',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 33 V39"/>
      <path d="M18 39 H30"/>
      <path d="M24 9 L16 20 H32 Z"/>
      <path d="M19 20 L14 27 H34 L29 20"/>
      <path d="M17 27 L12 33 H36 L31 27"/>
    `)
  },
  {
    id: 'plant-ginkgo',
    label: 'Ginkgo',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V26"/>
      <path d="M24 26 L10.5 19 C13 11 19 9 23.2 10.5 L24 16 L24.8 10.5 C29 9 35 11 37.5 19 Z"/>
      <path d="M24 26 L17 15" opacity="0.45"/>
      <path d="M24 26 L31 15" opacity="0.45"/>
    `)
  },
  {
    id: 'plant-sprout',
    label: 'Sprout',
    role: 'cad',
    svg: svgWrap(`
      <path d="M14 37 H34"/>
      <path d="M24 37 V23"/>
      <path d="M24 23 C24 17 19 13 13 13 C13 19 18 23 24 23 Z"/>
      <path d="M24 23 C24 17 29 13 35 13 C35 19 30 23 24 23 Z"/>
    `)
  },
  {
    id: 'plant-olive',
    label: 'Olive',
    role: 'cad',
    svg: svgWrap(`
      <path d="M12 37 C18 27 26 19 36 11"/>
      <ellipse cx="18" cy="24" rx="2.4" ry="5.5" transform="rotate(-38 18 24)"/>
      <ellipse cx="26" cy="17" rx="2.2" ry="5" transform="rotate(-40 26 17)"/>
      <ellipse cx="25" cy="29" rx="2.4" ry="5.5" transform="rotate(42 25 29)"/>
      <ellipse cx="32" cy="22" rx="2.2" ry="5" transform="rotate(40 32 22)"/>
    `)
  },

  // 9-32 (expanded CAD plant set)
  {
    id: 'plant-palm',
    label: 'Palm',
    role: 'cad',
    svg: svgWrap(`
      <path d="M22 39 C21 30 22 22 24 16"/>
      <path d="M15 39 H31" opacity="0.45"/>
      <path d="M24 16 C19 12 13 12 9 16"/>
      <path d="M24 16 C29 12 35 12 39 16"/>
      <path d="M24 16 C18 16 13 20 11 25"/>
      <path d="M24 16 C30 16 35 20 37 25"/>
      <path d="M24 16 C23 11 24 9 27 8"/>
    `)
  },
  {
    id: 'plant-oak',
    label: 'Oak',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V25"/>
      <path d="M24 32 C17 31 15 26 18 23 C14 21 15 16 19 15 C19 10 29 10 29 15 C33 16 34 21 30 23 C33 26 31 31 24 32 Z"/>
      <path d="M24 25 L19 20 M24 22 L29 18" opacity="0.45"/>
    `)
  },
  {
    id: 'plant-maple',
    label: 'Maple',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V27"/>
      <path d="M24 29 L14 26 L16 22 L11 19 L17 17 L16 13 L21 15 L24 9 L27 15 L32 13 L31 17 L37 19 L32 22 L34 26 Z"/>
      <path d="M24 27 V16" opacity="0.4"/>
    `)
  },
  {
    id: 'plant-willow',
    label: 'Willow',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V17"/>
      <path d="M24 17 C16 17 12 23 12 31"/>
      <path d="M24 17 C18.5 18 16 24 16 33"/>
      <path d="M24 17 C29.5 18 32 24 32 33"/>
      <path d="M24 17 C32 17 36 23 36 31"/>
      <path d="M18 15 C20 11 28 11 30 15"/>
    `)
  },
  {
    id: 'plant-bamboo',
    label: 'Bamboo',
    role: 'cad',
    svg: svgWrap(`
      <path d="M19 39 V10"/>
      <path d="M29 39 V14"/>
      <path d="M17.5 31 H20.5 M17.5 22 H20.5 M17.5 14 H20.5"/>
      <path d="M27.5 32 H30.5 M27.5 23 H30.5"/>
      <path d="M19 22 C14 20 11 17 11 14 C14.5 15 17.5 18 19 22 Z"/>
      <path d="M29 23 C34 21 37 18 37 15 C33.5 16 30.5 19 29 23 Z"/>
    `)
  },
  {
    id: 'plant-bonsai',
    label: 'Bonsai',
    role: 'cad',
    svg: svgWrap(`
      <path d="M14 35 H34 L31.5 39 H16.5 Z"/>
      <path d="M23 35 C22 30 27 28 25 22 C24 19 20 19 19 16"/>
      <path d="M25 24 H31"/>
      <ellipse cx="18" cy="14" rx="7" ry="3.2"/>
      <ellipse cx="31.5" cy="21.5" rx="5.5" ry="2.6"/>
    `)
  },
  {
    id: 'plant-lotus',
    label: 'Lotus',
    role: 'cad',
    svg: svgWrap(`
      <path d="M12 34 H36" opacity="0.45"/>
      <path d="M24 13 C20 18 20 25 24 30 C28 25 28 18 24 13 Z"/>
      <path d="M24 30 C16 28 13 22 15 16 C19 19 22 24 24 30"/>
      <path d="M24 30 C32 28 35 22 33 16 C29 19 26 24 24 30"/>
      <path d="M24 30 C15 31 10 28 9 23 C14 23 18 25 24 30"/>
      <path d="M24 30 C33 31 38 28 39 23 C34 23 30 25 24 30"/>
    `)
  },
  {
    id: 'plant-daisy',
    label: 'Daisy',
    role: 'cad',
    svg: svgWrap(`
      <circle cx="24" cy="20" r="3.6"/>
      <path d="M24 24 V39"/>
      <ellipse cx="24" cy="12.5" rx="2.1" ry="3.8"/>
      <ellipse cx="17.5" cy="16.2" rx="3.8" ry="2.1" transform="rotate(32 17.5 16.2)"/>
      <ellipse cx="30.5" cy="16.2" rx="3.8" ry="2.1" transform="rotate(-32 30.5 16.2)"/>
      <ellipse cx="17.5" cy="23.8" rx="3.8" ry="2.1" transform="rotate(-32 17.5 23.8)"/>
      <ellipse cx="30.5" cy="23.8" rx="3.8" ry="2.1" transform="rotate(32 30.5 23.8)"/>
    `)
  },
  {
    id: 'plant-sunflower',
    label: 'Sunflower',
    role: 'cad',
    svg: svgWrap(`
      <circle cx="24" cy="19" r="5.2"/>
      <path d="M24 29 V39"/>
      <path d="M24 35 C20 35 17 32.5 16 30 C19.5 30 22.5 32 24 35"/>
      <path d="M24 9.5 L25.8 13.5 M24 9.5 L22.2 13.5"/>
      <path d="M33.5 19 L29.5 20.8 M33.5 19 L29.5 17.2"/>
      <path d="M14.5 19 L18.5 20.8 M14.5 19 L18.5 17.2"/>
      <path d="M17.2 12.2 L20.5 14 M30.8 12.2 L27.5 14"/>
      <path d="M17.2 25.8 L20.5 24 M30.8 25.8 L27.5 24"/>
      <circle cx="24" cy="19" r="1.2" fill="currentColor" stroke="none" opacity="0.45"/>
    `)
  },
  {
    id: 'plant-rose',
    label: 'Rose',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 25 V39"/>
      <path d="M24 33 L18 29 M24 30 L30 27"/>
      <circle cx="24" cy="18" r="7"/>
      <path d="M24 18 C24 16.2 26 15.8 26.8 17.2 C27.8 19 25.8 21.5 23.2 21 C20.2 20.5 19.8 16.5 22.5 14.5 C25 12.8 28 14 29 16"/>
    `)
  },
  {
    id: 'plant-lavender',
    label: 'Lavender',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V10"/>
      <ellipse cx="21" cy="24" rx="2.1" ry="1.4" transform="rotate(-25 21 24)"/>
      <ellipse cx="27" cy="24" rx="2.1" ry="1.4" transform="rotate(25 27 24)"/>
      <ellipse cx="21" cy="19" rx="2" ry="1.3" transform="rotate(-25 21 19)"/>
      <ellipse cx="27" cy="19" rx="2" ry="1.3" transform="rotate(25 27 19)"/>
      <ellipse cx="21.5" cy="14" rx="1.8" ry="1.2" transform="rotate(-25 21.5 14)"/>
      <ellipse cx="26.5" cy="14" rx="1.8" ry="1.2" transform="rotate(25 26.5 14)"/>
      <path d="M24 33 C19 32 16 29.5 15 26.5 M24 33 C29 32 32 29.5 33 26.5"/>
    `)
  },
  {
    id: 'plant-poppy',
    label: 'Poppy',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 25 C24 31 23 35 22 39"/>
      <path d="M16 14 C13 18 15 24 24 25 C33 24 35 18 32 14 C29 10.5 26 11 24 13 C22 11 19 10.5 16 14 Z"/>
      <circle cx="24" cy="19" r="2.2" fill="currentColor" stroke="none"/>
      <path d="M24 19 L20 15.5 M24 19 L28 15.5" opacity="0.45"/>
    `)
  },
  {
    id: 'plant-clover',
    label: 'Clover',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 24 C24 31 22 36 20 39"/>
      <circle cx="24" cy="15" r="4.5"/>
      <circle cx="16.5" cy="21.5" r="4.5"/>
      <circle cx="31.5" cy="21.5" r="4.5"/>
      <circle cx="24" cy="21" r="2.6" fill="#FFFFFF" stroke="none"/>
      <path d="M24 20 V24"/>
    `)
  },
  {
    id: 'plant-eucalyptus',
    label: 'Eucalyptus',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 C23 28 24 18 25 9"/>
      <circle cx="18" cy="30" r="3.6"/>
      <circle cx="29.5" cy="27" r="3.6"/>
      <circle cx="19" cy="21" r="3.3"/>
      <circle cx="30" cy="18" r="3.3"/>
      <circle cx="21" cy="12.5" r="2.8"/>
    `)
  },
  {
    id: 'plant-ivy',
    label: 'Ivy',
    role: 'cad',
    svg: svgWrap(`
      <path d="M12 37 C17 28 26 24 35 12"/>
      <path d="M17 30 L12 24 L17.5 23 L19 18 L22 23.5"/>
      <path d="M25 23 L32 23.5 L31 29 L25.5 27.5"/>
      <path d="M31 17 L28 11 L34 11.5"/>
    `)
  },
  {
    id: 'plant-aloe',
    label: 'Aloe',
    role: 'cad',
    svg: svgWrap(`
      <path d="M14 38 H34"/>
      <path d="M24 38 L21 15 L24 10 L27 15 Z"/>
      <path d="M22 38 L13 21 L18 26 L21 34"/>
      <path d="M26 38 L35 21 L30 26 L27 34"/>
      <path d="M18 38 L10 31 L16 33"/>
      <path d="M30 38 L38 31 L32 33"/>
    `)
  },
  {
    id: 'plant-agave',
    label: 'Agave',
    role: 'cad',
    svg: svgWrap(`
      <path d="M13 38 H35"/>
      <path d="M24 38 L24 11"/>
      <path d="M24 38 L16 15 C18 22 20 30 24 38"/>
      <path d="M24 38 L32 15 C30 22 28 30 24 38"/>
      <path d="M24 38 C16 32 11 26 10 21 C15 24 20 30 24 38"/>
      <path d="M24 38 C32 32 37 26 38 21 C33 24 28 30 24 38"/>
    `)
  },
  {
    id: 'plant-mushroom',
    label: 'Mushroom',
    role: 'cad',
    svg: svgWrap(`
      <path d="M11 25 C11 16 17 11 24 11 C31 11 37 16 37 25 Z"/>
      <path d="M20 25 V35 C20 36.8 21.8 38 24 38 C26.2 38 28 36.8 28 35 V25"/>
      <circle cx="19" cy="18.5" r="1.4"/>
      <circle cx="29" cy="19.5" r="1.8"/>
      <circle cx="24" cy="15.5" r="1"/>
    `)
  },
  {
    id: 'plant-acorn',
    label: 'Acorn',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 9 V14"/>
      <path d="M14 22 C14 16.5 18 14 24 14 C30 14 34 16.5 34 22 Z"/>
      <path d="M15.5 22 C15.5 30 19.5 35.5 24 38 C28.5 35.5 32.5 30 32.5 22"/>
      <path d="M17.5 18 H30.5" opacity="0.45"/>
    `)
  },
  {
    id: 'plant-wheat',
    label: 'Wheat',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V13"/>
      <ellipse cx="20.5" cy="17" rx="2.1" ry="3.8" transform="rotate(-28 20.5 17)"/>
      <ellipse cx="27.5" cy="17" rx="2.1" ry="3.8" transform="rotate(28 27.5 17)"/>
      <ellipse cx="20.5" cy="24" rx="2.1" ry="3.8" transform="rotate(-28 20.5 24)"/>
      <ellipse cx="27.5" cy="24" rx="2.1" ry="3.8" transform="rotate(28 27.5 24)"/>
      <ellipse cx="20.5" cy="31" rx="2.1" ry="3.8" transform="rotate(-28 20.5 31)"/>
      <ellipse cx="27.5" cy="31" rx="2.1" ry="3.8" transform="rotate(28 27.5 31)"/>
      <path d="M24 13 L24 9"/>
    `)
  },
  {
    id: 'plant-reed',
    label: 'Reed',
    role: 'cad',
    svg: svgWrap(`
      <path d="M12 39 H36" opacity="0.45"/>
      <path d="M20 39 V11 M29 39 V16"/>
      <rect x="17.8" y="14" width="4.4" height="10" rx="2.2" fill="currentColor" stroke="none"/>
      <rect x="26.8" y="19" width="4.4" height="9" rx="2.2" fill="currentColor" stroke="none"/>
      <path d="M20 35 C15.5 32 13 28 12.5 24 M29 36 C33.5 33 36 29 36.5 25"/>
    `)
  },
  {
    id: 'plant-thistle',
    label: 'Thistle',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 27 V39"/>
      <path d="M18 16 C18 22 20.5 26 24 26 C27.5 26 30 22 30 16 Z"/>
      <path d="M19 16 L17 11 L21 13 L24 9 L27 13 L31 11 L29 16"/>
      <path d="M24 33 L16 30 L18.5 35 M24 33 L32 30 L29.5 35"/>
    `)
  },
  {
    id: 'plant-fig',
    label: 'Fig Leaf',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V23"/>
      <path d="M24 33 C17 33 13 29 14 24 C11 22 11 17 16 17 C16 13 19.5 11.5 21.5 13 C22.5 9.5 25.5 9.5 26.5 13 C28.5 11.5 32 13 32 17 C37 17 37 22 34 24 C35 29 31 33 24 33 Z"/>
      <path d="M24 26 L18 21 M24 26 L30 21" opacity="0.45"/>
    `)
  },
  {
    id: 'plant-dandelion',
    label: 'Dandelion',
    role: 'cad',
    svg: svgWrap(`
      <path d="M24 39 V21"/>
      <circle cx="24" cy="19" r="1.8" fill="currentColor" stroke="none"/>
      <path d="M24 19 V9 M24 19 L17 11.5 M24 19 L31 11.5 M24 19 L14 19 M24 19 L34 19 M24 19 L17.5 25.5 M24 19 L30.5 25.5"/>
      <circle cx="24" cy="9" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="17" cy="11.5" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="31" cy="11.5" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="14" cy="19" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="34" cy="19" r="0.9" fill="currentColor" stroke="none"/>
    `)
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
