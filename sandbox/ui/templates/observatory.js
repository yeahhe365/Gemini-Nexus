// Decorative landscape for an empty conversation. The same outline serves both themes.
export const Observatory = `
<svg class="nexus-landscape" viewBox="0 0 420 136" aria-hidden="true" fill="none">
    <defs>
        <linearGradient id="nx-sky" x2="0" y2="1">
            <stop stop-color="var(--sky-top)"/>
            <stop offset=".64" stop-color="var(--sky-edge)"/>
            <stop offset="1" stop-color="#ffa579"/>
        </linearGradient>
        <linearGradient id="nx-edge">
            <stop stop-color="white" stop-opacity="0"/>
            <stop offset=".18" stop-color="white"/>
            <stop offset=".82" stop-color="white"/>
            <stop offset="1" stop-color="white" stop-opacity="0"/>
        </linearGradient>
        <mask id="nx-horizon"><rect width="420" height="136" fill="url(#nx-edge)"/></mask>
        <clipPath id="nx-arch"><path d="M16 118 Q51 111 83 82 C108 71 113 92 136 59 A85 85 0 0 1 292 67 Q315 80 331 81 Q371 109 407 119Z"/></clipPath>
        <path id="nx-star" d="M0-6 Q.7-.7 5 0 Q.7.7 0 6 Q-.7.7-5 0 Q-.7-.7 0-6Z"/>
        <path id="nx-pine" d="M0 0l-4 12 2-1-5 11 3-1-5 10H9L4 21l3 1-5-11 2 1Z"/>
    </defs>
    <g mask="url(#nx-horizon)">
        <g clip-path="url(#nx-arch)">
            <rect x="8" y="4" width="404" height="116" fill="url(#nx-sky)"/>
            <circle cx="258" cy="74" r="24" fill="#ffe4ab" opacity=".2"/>
            <circle cx="258" cy="74" r="18" fill="#fff3ca"/>
            <path d="M46 88 131 85 182 65 210 85 239 77 248 83 290 57 336 90H46Z" fill="#a79ade"/>
            <path d="m102 95 50-12 27 5 36-15 24 10 42-15 65 24Z" fill="#8f84d0"/>
            <path d="M0 76Q87 69 129 79T236 95L290 85 405 118H0Z" fill="#7369b7"/>
            <g fill="white">
                <use href="#nx-star" transform="translate(189 29) scale(.76)"/>
                <use href="#nx-star" transform="translate(258 39) scale(.68)"/>
                <circle cx="167" cy="46" r="1.2"/><circle cx="211" cy="18" r="1"/>
                <circle cx="231" cy="28" r="1.3"/><circle cx="275" cy="51" r="1"/>
                <path d="m237 12-24 23-3 1 1-3Z"/>
            </g>
        </g>
        <path d="M51 97 Q93 91 110 68 Q117 75 132 77 T185 103 L121 116 36 114Z" fill="var(--hills)"/>
        <path d="m110 68 10 8-11-2-6 5 1-5Z" fill="#fff" opacity=".74"/>
        <path d="m250 102 40-23 12 3 17-14 13 12 11-2 33 21 35 18H273Z" fill="var(--hills)"/>
        <path d="m319 68 10 10-10-4-10 7Z" fill="#fff" opacity=".74"/>
        <path d="M0 115 Q45 116 85 99 T183 105Q237 121 287 95 T389 112L420 121H0Z" fill="var(--ridge)"/>
        <g fill="#5d56a3">
            <use href="#nx-pine" transform="translate(92 82) scale(.68)"/>
            <use href="#nx-pine" transform="translate(103 71) scale(1.1)"/>
            <use href="#nx-pine" transform="translate(112 87) scale(.65)"/>
            <use href="#nx-pine" transform="translate(318 76) scale(.74)"/>
            <use href="#nx-pine" transform="translate(334 63) scale(1.24)"/>
        </g>
        <path d="M0 120Q26 111 57 104T138 107Q183 75 229 92L256 99Q308 111 358 103T420 121Z" fill="#46427e"/>
        <!-- Observatory, shaded dome and telescope -->
        <path d="M181 68h50v24h-50Z" fill="#eee9ff"/>
        <path d="M205 68h26v25h-26Z" fill="#aeacea"/>
        <path d="M220 68h11v26h-11Z" fill="#6864bc"/>
        <path d="M181 68a25 25 0 0 1 50 0Z" fill="#433e85"/>
        <path d="M181 68a25 25 0 0 1 25-25q-10 4-11 25Z" fill="#9994ef"/>
        <path d="M206 43q16 2 17 25h-5q-1-18-12-25Z" fill="#272652"/>
        <path d="M205 44q6 3 7 22h-16q1-18 9-22Z" fill="#6c64c4"/>
        <g transform="rotate(-34 222 54)">
            <rect x="212" y="50" width="32" height="9" rx="1" fill="#302d62"/>
            <path d="M225 50h17v3h-17Z" fill="#aaa3f5"/>
            <rect x="241" y="48" width="4" height="13" rx="1" fill="#292853"/>
            <path d="M239 50v9" stroke="#ffb170" stroke-width="2"/>
        </g>
        <path d="M178 68h56" stroke="#25254d" stroke-width="4" stroke-linecap="round"/>
        <path d="M187 78v7m7-7v7m16-7v7m6-7v7" stroke="#37366c" stroke-width="3.8"/>
        <path d="M187 79v4m7-4v4m16-4v4m6-4v4" stroke="#ffbf71" stroke-width="2.5"/>
        <path d="M230 90h10v-9h11v10l9 5h-30Z" fill="#4c4987"/>
        <g fill="#27264f">
            <path d="M0 119Q45 102 100 110C155 122 161 89 207 89C261 89 252 111 304 104S377 108 420 118Q355 126 278 122T165 125Q64 130 0 119Z"/>
            <use href="#nx-pine" transform="translate(146 72) scale(1.28)"/>
            <use href="#nx-pine" transform="translate(132 87) scale(.84)"/>
            <use href="#nx-pine" transform="translate(162 81) scale(.86)"/>
            <use href="#nx-pine" transform="translate(278 82) scale(.81)"/>
            <use href="#nx-pine" transform="translate(293 63) scale(1.51)"/>
            <use href="#nx-pine" transform="translate(305 84) scale(.86)"/>
            <use href="#nx-pine" transform="translate(351 78) scale(.95)"/>
            <use href="#nx-pine" transform="translate(75 91) scale(.8)"/>
        </g>
        <path d="M203 91C177 105 264 99 225 112L193 124H165L213 111C260 99 172 107 203 91Z" fill="#9689ec"/>
        <path d="M206 93Q217 95 194 97M100 115l25 2m123-3 15-1m18-3 28-2" stroke="#a095f6" stroke-linecap="round" opacity=".65"/>
    </g>
    <g fill="var(--brand)">
        <use href="#nx-star" x="123" y="44"/>
        <use href="#nx-star" x="309" y="28"/>
        <use href="#nx-star" transform="translate(86 62) scale(.57)"/>
        <circle cx="144" cy="29" r="1.6"/><circle cx="357" cy="69" r="1.7"/>
        <circle cx="67" cy="81" r="1.2"/><circle cx="286" cy="23" r="1.2"/>
    </g>
    <g fill="#ffae57"><use href="#nx-star" x="335" y="48"/><circle cx="102" cy="37" r="2"/></g>
</svg>`;
