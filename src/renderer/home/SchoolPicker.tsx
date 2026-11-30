// Pick your school: Milo puts on a scarf in its colors (colors only, never logos or mascots).
import { useEffect, useState } from "react";
import MiloArt from "../MiloArt";
import { readSchool, saveSchool, scarfColor, SCHOOLS } from "../schools";

export default function SchoolPicker() {
  const [school, setSchool] = useState(() => readSchool());
  useEffect(() => {
    const on = () => setSchool(readSchool());
    window.addEventListener("milo-school", on);
    return () => window.removeEventListener("milo-school", on);
  }, []);
  const pick = (id: string) => saveSchool(id ? { id, scarf: true } : null);
  const toggle = () => school && saveSchool({ id: school.id, custom: school.id === "custom" ? school.colors : undefined, name: school.name, scarf: !school.scarf });
  return (
    <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
      <MiloArt pose="happy" height={120} />
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 200, flex: 1 }}>
        <label htmlFor="milo-school" className="hb-muted">Your school</label>
        <select id="milo-school" value={school?.id ?? ""} onChange={(e) => pick(e.target.value)} style={{ minHeight: 40, borderRadius: 10, padding: "0 10px", fontSize: 14 }}>
          <option value="">No school colors</option>
          {SCHOOLS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {school && (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span aria-hidden style={{ width: 18, height: 18, borderRadius: 6, background: school.colors[0], border: "1px solid #0002" }} />
            <span aria-hidden style={{ width: 18, height: 18, borderRadius: 6, background: school.colors[1], border: "1px solid #0002" }} />
            <button className="hb-ghost" onClick={toggle} style={{ minHeight: 36 }}>
              {school.scarf ? "Take the scarf off" : "Wear the scarf"}
            </button>
          </div>
        )}
        {school?.scarf && <span className="hb-muted">Scarf color: {scarfColor(school) === school.colors[0] ? "main color" : "second color, so it shows on his purple"}</span>}
      </div>
    </div>
  );
}
