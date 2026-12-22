import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { plural, todayIn } from "../lib/format";
import { Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Locations & rooms (owners and admins), as in the preview. Locations are set up with the studio
 * when it joins; here each one's rooms are added, changed or removed. A room either holds a number
 * of people or has named spots (e.g. "Reformer 1") that clients choose from, laid out in rows.
 * The API asks first if upcoming classes would be bigger than a room, or if booked spots would go.
 */
interface Loc { id: string; name: string; timezone: string; address: string | null }
export interface Room { id: string; name: string; locationId: string; capacity: number | null; spotLabels: string[] | null; spotColumns: number | null }

/** e.g. "Singapore time (UTC+8)". */
function zoneText(tz: string) {
  try {
    const off = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
    const city = tz.split("/").pop()!.replace(/_/g, " ");
    return `${city} time (${off.replace("GMT", "UTC")})`;
  } catch { return tz; }
}

export function Rooms() {
  const [locs, setLocs] = useState<Loc[] | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [week, setWeek] = useState<Map<string, number>>(new Map());
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ room?: Room; locationId: string } | null>(null);
  const [remove, setRemove] = useState<Room | null>(null);
  const [toast, say] = useToast();
  const load = useCallback(() => {
    Promise.all([api<Loc[]>("GET", "/locations"), api<Room[]>("GET", "/rooms")]).then(async ([l, r]) => {
      setLocs(l); setRooms(r); setErr(null);
      const cal = await api<{ sessions: { roomId: string | null; status: string }[] }>("GET", `/calendar?view=week&date=${todayIn(l[0]?.timezone ?? "Asia/Singapore")}`).catch(() => ({ sessions: [] }));
      const m = new Map<string, number>();
      for (const x of cal.sessions) if (x.roomId && x.status === "scheduled") m.set(x.roomId, (m.get(x.roomId) ?? 0) + 1);
      setWeek(m);
    }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const done = (m: string) => { setEdit(null); setRemove(null); say(m); load(); };
  if (err) return <Notice kind="error" title="Locations didn't load">{err}</Notice>;
  if (!locs) return <p className="loading">Loading…</p>;
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Locations &amp; rooms</h1>
          <p className="muted">Your locations are set up with you when you join. Add, change or remove the rooms in each one here.</p>
        </div>
      </div>
      {locs.map((l) => {
        const mine = rooms.filter((r) => r.locationId === l.id);
        return (
          <section key={l.id} className="card" aria-label={l.name}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <div><h2>{l.name}</h2><span className="muted">{l.address ? `${l.address} · ` : ""}{zoneText(l.timezone)}</span></div>
              <button type="button" className="btn" onClick={() => setEdit({ locationId: l.id })}>+ Add room</button>
            </div>
            <div className="tblwrap">
              <table className="tbl cards">
                <thead><tr><th>Room</th><th className="num">Holds</th><th>Spots clients choose from</th><th className="num">Classes this week</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {mine.map((r) => (
                    <tr key={r.id} aria-label={r.name}>
                      <td><b>{r.name}</b></td>
                      <td className="num" data-label="Holds">{r.capacity ?? <span className="muted">Any number</span>}</td>
                      <td className="full">{r.spotLabels?.length ? `${plural(r.spotLabels.length, "spot")} · ${r.spotLabels[0]}${r.spotLabels.length > 1 ? ` to ${r.spotLabels.at(-1)}` : ""}` : <span className="muted">No named spots</span>}</td>
                      <td className="num" data-label="This week">{week.get(r.id) ?? 0}</td>
                      <td className="full"><span className="row nowrap"><button type="button" className="btn ghost sm" onClick={() => setEdit({ room: r, locationId: l.id })}>Edit</button><button type="button" className="btn ghost sm danger" onClick={() => setRemove(r)}>Remove</button></span></td>
                    </tr>
                  ))}
                  {!mine.length && <tr><td colSpan={5} className="empty">No rooms yet. Add one to start scheduling classes in it.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <span className="hint">One open space? You don't need any rooms: choose “No room” when you add a class, and it's shown at the location. Need another location? Get in touch and we'll add it for you.</span>
      {edit && <RoomEditor room={edit.room} where={locs.find((l) => l.id === edit.locationId)!} onClose={() => setEdit(null)} onDone={done} />}
      {remove && <RemoveRoom room={remove} others={rooms.filter((r) => r.locationId === remove.locationId && r.id !== remove.id)} onClose={() => setRemove(null)} onDone={done} />}
      {toast}
    </>
  );
}

/** Add or edit a room: name, how many it holds, and (optionally) named spots and how they're laid out. */
function RoomEditor({ room, where, onClose, onDone }: { room?: Room; where: Loc; onClose(): void; onDone(m: string): void }) {
  const [name, setName] = useState(room?.name ?? "");
  const [spots, setSpots] = useState(!!room?.spotLabels?.length);
  const [cap, setCap] = useState(String(room?.capacity ?? 12));
  const [labels, setLabels] = useState((room?.spotLabels ?? []).join("\n"));
  const [cols, setCols] = useState(String(room?.spotColumns ?? 4));
  const [prefix, setPrefix] = useState((room?.spotLabels?.[0] ?? "").replace(/\s*\d+$/, "") || "Spot");
  const [count, setCount] = useState(String(room?.spotLabels?.length || 12));
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const list = labels.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const colsN = Math.min(20, Math.max(1, Number(cols) || 4));
  const fill = () => {
    const n = Math.min(200, Math.max(1, Number(count) || 1));
    setLabels(Array.from({ length: n }, (_, i) => `${prefix.trim() || "Spot"} ${i + 1}`).join("\n"));
  };
  const save = () => {
    if (!name.trim()) { setProblem("Give the room a name."); return; }
    if (spots && !list.length) { setProblem("Add the spots' names, one per line, or use Number them."); return; }
    if (spots && new Set(list.map((x) => x.toLowerCase())).size !== list.length) { setProblem("Each spot needs a different name."); return; }
    setProblem(null);
    const body = spots
      ? { name: name.trim(), spotLabels: list, spotColumns: colsN, capacity: list.length }
      : { name: name.trim(), spotLabels: null, capacity: Math.max(1, Number(cap) || 1) };
    void confirm.run(
      (ack) => api(room ? "PATCH" : "POST", room ? `/rooms/${room.id}` : "/rooms", room ? { ...body, acknowledge: ack } : { ...body, locationId: where.id, spotLabels: body.spotLabels ?? undefined }),
      () => onDone(room ? `${name.trim()} saved.` : `${name.trim()} added at ${where.name}.`),
    );
  };
  return (
    <Modal title={room ? `Edit ${room.name}` : `New room at ${where.name}`} wide onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>{room ? "Save" : "Add room"}</button>
    </>}>
      <label className="fld">Name<input aria-label="Name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Reformer Studio" /></label>
      <label className="check"><input type="checkbox" checked={spots} onChange={(e) => setSpots(e.target.checked)} /> Clients choose a spot (e.g. a reformer or bike) when they book</label>
      {spots ? <>
        <div className="formgrid">
          <div className="fld full"><span>Fill in the names <span className="hint">A name and how many, e.g. Reformer and 12 gives Reformer 1 to Reformer 12.</span></span>
            <span className="row"><input aria-label="Spot name" style={{ flex: "1 1 160px", minWidth: 0 }} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="e.g. Reformer" /><input aria-label="Number of spots" type="number" min={1} max={200} style={{ width: 80 }} value={count} onChange={(e) => setCount(e.target.value)} /><button type="button" className="btn" onClick={fill}>Number them</button></span>
          </div>
          <label className="fld">Spots per row<input aria-label="Spots per row" type="number" min={1} max={20} style={{ maxWidth: 120 }} value={cols} onChange={(e) => setCols(e.target.value)} /><span className="hint">How the room looks when clients pick.</span></label>
        </div>
        <label className="fld"><span>Spot names <span className="hint">One per line, front-left first. The room holds as many people as it has spots ({list.length}).</span></span>
          <textarea aria-label="Spot names" rows={5} value={labels} onChange={(e) => setLabels(e.target.value)} />
        </label>
        <div className="fld"><span>How clients see it</span>
          <div className="roomview" aria-label="Room layout">
            <div className="front">Front of room · Instructor</div>
            <div className="spotgrid" style={{ gridTemplateColumns: `repeat(${colsN}, minmax(0, 1fr))` }}>{list.map((l, i) => <span key={`${l}${i}`} className="spot">{l}</span>)}</div>
          </div>
        </div>
      </> : (
        <label className="fld">Holds (people)<input aria-label="Holds (people)" type="number" min={1} max={500} style={{ maxWidth: 140 }} value={cap} onChange={(e) => setCap(e.target.value)} /></label>
      )}
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

/** Remove a room: its upcoming classes move to another room here, or stay without a room (asked first). */
function RemoveRoom({ room, others, onClose, onDone }: { room: Room; others: Room[]; onClose(): void; onDone(m: string): void }) {
  const [to, setTo] = useState(others[0]?.id ?? "");
  const confirm = useConfirm();
  const save = () => void confirm.run(
    (ack) => api<{ classesMoved: number; movedTo: string | null }>("POST", `/rooms/${room.id}/remove`, { moveToRoomId: to || null, acknowledge: ack }),
    () => onDone(`${room.name} removed.`),
  );
  return (
    <Modal title={`Remove ${room.name}?`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep it</button>
      <button type="submit" className="btn danger" disabled={confirm.busy}>Remove room</button>
    </>}>
      <span className="hint">Past classes keep it in their history. Its upcoming classes, and any templates or repeating classes that use it, move to the room you choose.</span>
      <label className="fld">Move its upcoming classes to
        <select aria-label="Move its upcoming classes to" value={to} onChange={(e) => setTo(e.target.value)}>
          {others.map((r) => <option key={r.id} value={r.id}>{r.name}{r.capacity ? ` (holds ${r.capacity})` : ""}</option>)}
          <option value="">No room (they stay at the location)</option>
        </select>
      </label>
      {confirm.node}
    </Modal>
  );
}
