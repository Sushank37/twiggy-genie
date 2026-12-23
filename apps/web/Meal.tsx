// Original line illustration of a dosa with sambar and chutney.
export function Meal() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 340 175"
      className="meal"
      fill="none"
      stroke="#763619"
      strokeWidth="2"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <g transform="rotate(-9 166 90)">
        <ellipse
          cx="168"
          cy="102"
          rx="138"
          ry="57"
          fill="#efd9ba"
          stroke="none"
        />
        <ellipse cx="165" cy="94" rx="138" ry="57" fill="#fff9eb" />
        <ellipse cx="165" cy="94" rx="127" ry="48" stroke="#cd7542" />
        <path
          d="M47 99Q156 3 276 91Q201 146 47 99Z"
          fill="#839b55"
          stroke="#43582b"
        />
        <path
          d="M55 98L262 91M91 96l48-28m-18 27 41-29m-5 29 40-29m-81 31 33 16m3-18 32 17"
          stroke="#526831"
        />
        <path
          d="M62 75Q74 47 103 51L252 72Q268 91 238 110L69 98Z"
          fill="#f7b553"
        />
        <path
          d="M65 83L239 101M95 60l142 18M106 66l91 11M78 90l106 10"
          stroke="#c46020"
        />
        <ellipse cx="70" cy="86" rx="12" ry="15" fill="#9d481b" />
        <path d="M63 92q-4-20 11-14q8 10-2 15q-6-2-4-8" stroke="#ffca67" />
        {Array.from({ length: 29 }, (_, i) => (
          <path
            key={i}
            d={`M${96 + i * 5} ${68 + i * 0.52 + ((i * 13) % 17)}l3 1`}
            stroke="#cf6b26"
          />
        ))}
        {["#e97726", "#b3bf73", "#fff3c2"].map((fill, i) => (
          <g
            key={fill}
            transform={`translate(${115 + i * 54} ${118 + (i === 1 ? 6 : 0)})`}
          >
            <path d="M-24 0Q-22 24 0 23T24 0" fill="#fff7e8" />
            <ellipse rx="24" ry="11" fill={fill} />
            <path d="M-10 1l4 2M9-3l-2 1M1 5h1M-3-5h1" />
            <path
              d="M-2 0q6-5 13 3q-7 3-13-3"
              fill="#527339"
              stroke="#527339"
            />
          </g>
        ))}
      </g>
      <path
        d="M37 45l-9-9m22 2-2-13M26 58l-12-3M294 45q14-2 15-17q3 14 14 17q-13 2-14 16q-1-14-15-16"
        stroke="#c74b15"
        strokeWidth="3"
      />
    </svg>
  );
}
