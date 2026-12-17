export type ServiceIconName =
  | "ticket"
  | "restaurant"
  | "lounge"
  | "nightclub"
  | "transport"
  | "travel"
  | "more";

/**
 * Small, flat 2D service illustrations for the SIKA shortcuts.
 * Keep the drawings colorful and light, without a tile or 3D effect.
 */
export function ServiceIcon({
  name,
  className = "",
}: {
  name: ServiceIconName;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      focusable="false"
      fill="none"
    >
      {name === "ticket" && (
        <g transform="rotate(-7 32 32)">
          <path d="M12 18a5 5 0 0 1 5-5h30a5 5 0 0 1 5 5v7a7 7 0 0 0 0 14v7a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5v-7a7 7 0 0 0 0-14z" fill="#FFD43B" />
          <path d="M37 14v38" stroke="#E8A900" strokeWidth="2.5" strokeDasharray="3 4" />
          <path d="m25 22 2.4 5 5.5.8-4 3.9.9 5.5-4.8-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z" fill="#F28B20" />
          <path d="m45 19 1.5 3.1 3.5.5-2.5 2.4.6 3.5-3.1-1.6-3.1 1.6.6-3.5-2.5-2.4 3.5-.5z" fill="#FFF4BA" />
        </g>
      )}

      {name === "restaurant" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12v16M14 12v9a6 6 0 0 0 12 0v-9M20 28v26" stroke="#F07824" strokeWidth="5" />
          <path d="M43 12c-5 7-6 17-1 22v20" stroke="#F07824" strokeWidth="5" />
          <path d="M45 12v14" stroke="#E95A3D" strokeWidth="4" />
          <path d="M49 12v14" stroke="#E95A3D" strokeWidth="4" />
          <circle cx="20" cy="10" r="2.5" fill="#F7B52C" stroke="none" />
          <path d="M35 48h14" stroke="#F7B52C" strokeWidth="3" />
        </g>
      )}

      {name === "lounge" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 15h40L34 38v13" stroke="#6D55C7" strokeWidth="4" />
          <path d="M18 20h28L34 36z" fill="#F5A0B7" />
          <path d="M34 38v13M25 54h18" stroke="#6D55C7" strokeWidth="4" />
          <circle cx="44" cy="17" r="7" fill="#FFD43B" />
          <path d="M44 10v14" stroke="#F28B20" strokeWidth="2" />
          <path d="m20 24 8 8" stroke="#FFFFFF" strokeWidth="2.5" />
        </g>
      )}

      {name === "nightclub" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 34v-4a19 19 0 0 1 38 0v4" stroke="#7956C8" strokeWidth="6" />
          <rect x="10" y="31" width="13" height="20" rx="6" fill="#FF6F91" />
          <rect x="41" y="31" width="13" height="20" rx="6" fill="#FF6F91" />
          <path d="M27 18v15l-7 2V22z" fill="#FFD43B" />
          <path d="M27 18v15" stroke="#F28B20" strokeWidth="2" />
          <path d="M47 9v8M43 13h8" stroke="#F5A0B7" strokeWidth="3" />
        </g>
      )}

      {name === "transport" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect x="8" y="15" width="48" height="34" rx="8" fill="#51B9F2" />
          <path d="M14 21h36v15H14z" fill="#DDF6FF" />
          <path d="M32 21v15" stroke="#51B9F2" strokeWidth="2.5" />
          <path d="M12 41h40" stroke="#168BD0" strokeWidth="3" />
          <circle cx="19" cy="49" r="5" fill="#3D4656" />
          <circle cx="45" cy="49" r="5" fill="#3D4656" />
          <circle cx="19" cy="49" r="2" fill="#FFFFFF" />
          <circle cx="45" cy="49" r="2" fill="#FFFFFF" />
          <path d="M45 10h8" stroke="#F7BD28" strokeWidth="4" />
        </g>
      )}

      {name === "travel" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="m8 36 19-5 9-19c1-3 5-3 6 0l-3 17 13 7c3 2 2 6-2 6l-15-3-9 12-4-1 4-14-16 4z" fill="#54BDEB" />
          <path d="m8 36 19-5 9-19c1-3 5-3 6 0l-3 17 13 7c3 2 2 6-2 6l-15-3-9 12-4-1 4-14-16 4z" stroke="#168BD0" strokeWidth="2" />
          <path d="M14 51h16" stroke="#8A6AD7" strokeWidth="3" />
        </g>
      )}

      {name === "more" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect x="10" y="10" width="19" height="19" rx="6" fill="#F7C934" />
          <rect x="35" y="10" width="19" height="19" rx="6" fill="#A88BEA" />
          <rect x="10" y="35" width="19" height="19" rx="6" fill="#FF91AD" />
          <rect x="35" y="35" width="19" height="19" rx="6" fill="#62C8E9" />
          <path d="M44.5 39v11M39 44.5h11" stroke="#FFFFFF" strokeWidth="3.5" />
        </g>
      )}
    </svg>
  );
}
