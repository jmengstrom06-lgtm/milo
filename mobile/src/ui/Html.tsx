// A paper, slides or a drawing, as its own page. No scripts run in it and it opens nothing by itself.
import { WebView } from "react-native-webview";
export default function Html({ html, onDraw }: { html: string; onDraw?: () => void }) {
  return <WebView testID="page" originWhitelist={["about:blank"]} source={{ html, baseUrl: "about:blank" }} javaScriptEnabled={false} allowsLinkPreview={false} setSupportMultipleWindows={false} onShouldStartLoadWithRequest={(r) => /^about:/.test(r.url)} onLoadEnd={onDraw} style={{ flex: 1, backgroundColor: "transparent" }} contentInsetAdjustmentBehavior="never" />;
}
/** A PDF or a picture kept on the phone. */
export const FilePage = ({ uri }: { uri: string }) => <WebView testID="page" originWhitelist={["file://*"]} source={{ uri }} allowingReadAccessToURL={uri} javaScriptEnabled={false} style={{ flex: 1, backgroundColor: "#fff" }} />;
