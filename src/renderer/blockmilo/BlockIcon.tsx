// Milo's face at small sizes (next to a message, in the sidebar): plain SVG, no canvas. Eyes follow the mood.
type Face = "open" | "closed" | "wide" | "low";
export const faceFor = (mood: string): Face => (mood === "sleep" ? "closed" : mood === "celebrate" || mood === "happy" ? "low" : mood === "listen" || mood === "worried" ? "wide" : "open");

export default function BlockIcon({ size = 32, mood = "idle", title }: { size?: number; mood?: string; title?: string }) {
  const h = { open: [5.6, 4.4], wide: [7.2, 5.8], low: [2.6, 2.1], closed: [1, 1] }[faceFor(mood)];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} style={{ display: "block", flex: "none" }}>
      <g fill="#0b0813" stroke="#8468d8" strokeWidth="1">
        <rect x="9" y="24" width="5" height="6" rx="1.3" />
        <rect x="18" y="24" width="5" height="6" rx="1.3" />
        <rect x="2.4" y="14" width="3" height="7.5" rx="1.4" />
        <rect x="26.6" y="14" width="3" height="7.5" rx="1.4" />
        <path d="M8.500 3H17.500Q18.500 3 18.500 4V10H25Q26 10 26 11V23Q26 25.500 23.500 25.500H8.500Q6 25.500 6 23V5.500Q6 3 8.500 3Z" />
      </g>
      <path d="M20.600 3.600V7.900H25.400" fill="none" stroke="#a78bff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <g fill="#b99bff">
        <rect x="10" y={19.5 - h[0]} width="3.200" height={h[0]} rx="0.6" />
        <rect x="18" y={19.5 - h[1]} width="3.200" height={h[1]} rx="0.6" />
      </g>
    </svg>
  );
}
