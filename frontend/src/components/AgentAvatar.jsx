import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Rect, Path, Ellipse, G, Defs, LinearGradient, Stop, Line } from 'react-native-svg';

/**
 * Configurația vizuală a fiecărui agent-astronaut.
 * - accent: culoarea costumului / detaliilor
 * - visor: gradientul vizierei
 * - emblem: simbolul de pe piept (specific rolului)
 */
export const AGENT_AVATARS = {
    calendar: {
        name: 'Chronos',
        role: 'Calendar',
        accent: '#818cf8',
        accentDark: '#4f46e5',
        visor: ['#a5b4fc', '#312e81'],
        emblem: 'clock',
    },
    planner: {
        name: 'Maestro',
        role: 'Planner',
        accent: '#f59e0b',
        accentDark: '#b45309',
        visor: ['#fde68a', '#78350f'],
        emblem: 'star',
    },
    task: {
        name: 'Scribe',
        role: 'Tasks & Notes',
        accent: '#22c55e',
        accentDark: '#15803d',
        visor: ['#86efac', '#14532d'],
        emblem: 'pen',
    },
    email: {
        name: 'Hermes',
        role: 'Email',
        accent: '#22d3ee',
        accentDark: '#0e7490',
        visor: ['#a5f3fc', '#164e63'],
        emblem: 'envelope',
        wings: true, // aripioare pe cască – mesagerul zeilor
    },
};

/** Găsește id-ul agentului după id, nume („Chronos”) sau eticheta din selector („Chronos (Calendar)”). */
export function resolveAgentId(value) {
    if (!value) return 'calendar';
    if (AGENT_AVATARS[value]) return value;
    const lower = String(value).toLowerCase();
    const found = Object.entries(AGENT_AVATARS).find(([, a]) => lower.startsWith(a.name.toLowerCase()));
    return found ? found[0] : 'calendar';
}

function Emblem({ type, color }) {
    // Emblema e desenată pe pieptul costumului, centrată în (50, 84).
    switch (type) {
        case 'clock':
            return (
                <G>
                    <Circle cx="50" cy="84" r="7" fill="#0b1226" stroke={color} strokeWidth="1.8" />
                    <Line x1="50" y1="84" x2="50" y2="79.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
                    <Line x1="50" y1="84" x2="53.5" y2="85.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
                </G>
            );
        case 'star':
            return (
                <Path
                    d="M50 76.5 L52.2 81.4 L57.4 81.9 L53.5 85.3 L54.7 90.4 L50 87.7 L45.3 90.4 L46.5 85.3 L42.6 81.9 L47.8 81.4 Z"
                    fill={color}
                    stroke="#0b1226"
                    strokeWidth="0.8"
                />
            );
        case 'pen':
            return (
                <G>
                    <Rect x="43" y="78" width="14" height="12" rx="2" fill="#0b1226" stroke={color} strokeWidth="1.5" />
                    <Line x1="46" y1="82" x2="54" y2="82" stroke={color} strokeWidth="1.3" strokeLinecap="round" />
                    <Line x1="46" y1="86" x2="51" y2="86" stroke={color} strokeWidth="1.3" strokeLinecap="round" />
                </G>
            );
        case 'envelope':
            return (
                <G>
                    <Rect x="42" y="78.5" width="16" height="11" rx="1.8" fill="#0b1226" stroke={color} strokeWidth="1.5" />
                    <Path d="M42.8 79.5 L50 85 L57.2 79.5" fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
                </G>
            );
        default:
            return null;
    }
}

/** Aripioarele lui Hermes, prinse de comunicatoarele laterale ale căștii. */
function Wings({ color, colorDark }) {
    const wing = 'M0 0 C-5 -3 -11 -4 -15 -2 C-11 -1 -8 0 -6 1 C-10 1 -13 2 -15 4 C-10 4 -6 3 -3 2 Z';
    return (
        <G>
            <G transform="translate(21 40)">
                <Path d={wing} fill={color} stroke={colorDark} strokeWidth="0.8" strokeLinejoin="round" />
            </G>
            <G transform="translate(79 40) scale(-1 1)">
                <Path d={wing} fill={color} stroke={colorDark} strokeWidth="0.8" strokeLinejoin="round" />
            </G>
        </G>
    );
}

/**
 * Avatar SVG în formă de astronaut, unic pentru fiecare agent AI.
 *
 * Props:
 *  - agent: id ('calendar' | 'planner' | 'task' | 'email'), nume sau etichetă din selector
 *  - size: dimensiunea în px
 *  - active: adaugă un inel luminos în jurul avatarului
 *  - dimmed: afișează avatarul estompat (ex. agenți neimplementați)
 */
export default function AgentAvatar({ agent = 'calendar', size = 40, active = false, dimmed = false }) {
    const id = resolveAgentId(agent);
    const cfg = AGENT_AVATARS[id];
    const gradId = `visor-${id}`;
    const shineId = `helmet-${id}`;

    return (
        <View
            style={{
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: 'rgba(15, 23, 42, 0.9)',
                borderWidth: active ? 2 : 1,
                borderColor: active ? cfg.accent : 'rgba(148, 163, 184, 0.25)',
                justifyContent: 'center',
                alignItems: 'center',
                overflow: 'hidden',
                opacity: dimmed ? 0.45 : 1,
                ...(active ? { shadowColor: cfg.accent, shadowOpacity: 0.7, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } } : null),
            }}
        >
            <Svg width={size} height={size} viewBox="0 0 100 100">
                <Defs>
                    <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
                        <Stop offset="0" stopColor={cfg.visor[0]} />
                        <Stop offset="1" stopColor={cfg.visor[1]} />
                    </LinearGradient>
                    <LinearGradient id={shineId} x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0" stopColor="#ffffff" />
                        <Stop offset="1" stopColor="#cbd5e1" />
                    </LinearGradient>
                </Defs>

                {/* stele de fundal */}
                <Circle cx="14" cy="18" r="1.2" fill="#e2e8f0" opacity="0.8" />
                <Circle cx="86" cy="14" r="1" fill="#e2e8f0" opacity="0.6" />
                <Circle cx="88" cy="46" r="1.3" fill="#e2e8f0" opacity="0.7" />
                <Circle cx="10" cy="54" r="0.9" fill="#e2e8f0" opacity="0.5" />

                {/* corp / costum */}
                <Path d="M22 100 C22 78 34 68 50 68 C66 68 78 78 78 100 Z" fill={`url(#${shineId})`} />
                <Path d="M22 100 C22 90 25 82 30 77 L30 100 Z" fill={cfg.accent} opacity="0.85" />
                <Path d="M78 100 C78 90 75 82 70 77 L70 100 Z" fill={cfg.accent} opacity="0.85" />
                <Emblem type={cfg.emblem} color={cfg.accent} />

                {/* guler cască */}
                <Ellipse cx="50" cy="68" rx="20" ry="5" fill={cfg.accentDark} />

                {/* antenă */}
                <Line x1="68" y1="22" x2="74" y2="10" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
                <Circle cx="74" cy="9" r="3" fill={cfg.accent} />

                {/* cască */}
                <Circle cx="50" cy="42" r="26" fill={`url(#${shineId})`} stroke={cfg.accentDark} strokeWidth="1.5" />
                {cfg.wings && <Wings color="#ecfeff" colorDark={cfg.accentDark} />}
                {/* urechi / comunicatoare laterale */}
                <Rect x="20" y="36" width="6" height="13" rx="3" fill={cfg.accent} />
                <Rect x="74" y="36" width="6" height="13" rx="3" fill={cfg.accent} />

                {/* vizieră */}
                <Path
                    d="M31 42 C31 30 39 25 50 25 C61 25 69 30 69 42 C69 53 61 58 50 58 C39 58 31 53 31 42 Z"
                    fill={`url(#${gradId})`}
                    stroke="#0b1226"
                    strokeWidth="1.2"
                />
                {/* reflexii pe vizieră */}
                <Path d="M37 35 C39 30 44 28 49 28" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.75" />
                <Circle cx="61" cy="49" r="2" fill="#ffffff" opacity="0.5" />
            </Svg>
        </View>
    );
}
