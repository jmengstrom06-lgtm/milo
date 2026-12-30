// (The web build is for building and pictures only.)
export default function Html({ html, onDraw }: { html: string; onDraw?: () => void }) {
  return <iframe data-testid="page" srcDoc={html} sandbox="" onLoad={onDraw} style={{ flex: 1, border: 0, width: "100%", height: "100%" }} />;
}
export const FilePage = ({ uri }: { uri: string }) => <iframe data-testid="page" src={uri} sandbox="" style={{ flex: 1, border: 0, width: "100%", background: "#fff" }} />;
