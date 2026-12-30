// (The web build is for building and pictures only.)
export default function Html({ html, onDraw }: { html: string; onDraw?: () => void }) {
  return <iframe data-testid="page" srcDoc={html} sandbox="allow-same-origin" onLoad={onDraw} style={{ flex: 1, border: 0, width: "100%", height: "100%" }} />;
}
export const FilePage = ({ uri }: { uri: string }) => <iframe data-testid="page" src={uri} sandbox="allow-same-origin" style={{ flex: 1, border: 0, width: "100%", background: "#fff" }} />;
