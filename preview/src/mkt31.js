  // ===========================================================================
  // The month. On computers: every day of the weeks the month touches, each class with its time,
  // who teaches it (admins and Front of House) and its full name on a line of its own.
  // Month on phones, for staff. The month as a grid of days (a dot for each class), with the
  // chosen day's classes listed underneath by name. Admins and Front of House also see who
  // teaches each class; instructors see their own classes. Tap a day to choose it, tap a class
  // to open it, and "Hour by hour" opens the day view. Computers keep the full month grid.
  // ===========================================================================
  {
    const phone = () => window.matchMedia("(max-width: 760px)").matches;
    const PM = (state.pm ||= { day: null, seen: null });
    const sameMonth = (d, a) => d.getMonth() === a.getMonth() && d.getFullYear() === a.getFullYear();
    const LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

    /** The day to show. Moving to another month (‹ › or Today) picks again; tapping a day keeps it. */
    function chosenDay() {
      const a = state.anchor;
      if (PM.day && PM.seen === a.getTime()) return fromYmdHm(PM.day, "00:00");
      let d;
      if (a.getDate() !== 1 || sameDay(a, NOW)) d = day(a); // Today, or a day picked elsewhere
      else if (sameMonth(NOW, a)) d = day(NOW);
      else {
        const list = visibleSessions();
        d = new Date(a.getFullYear(), a.getMonth(), 1);
        for (let i = 0; i < 31; i++) { const x = addDays(d, i); if (!sameMonth(x, a)) break; if (list.some((s) => sameDay(s.start, x))) { d = x; break; } }
      }
      choose(d);
      return d;
    }
    /** Whole weeks (Monday to Sunday) that the month touches, so the last row is never cut short. */
    function weeksIn(a) {
      const first = new Date(a.getFullYear(), a.getMonth(), 1), last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
      return Math.round((startOfWeek(last) - startOfWeek(first)) / (7 * 864e5)) + 1;
    }
    function choose(d) { PM.day = ymd(d); state.anchor = day(d); PM.seen = state.anchor.getTime(); }

    function gridHTML(sel) {
      const a = state.anchor, list = visibleSessions();
      const start = startOfWeek(new Date(a.getFullYear(), a.getMonth(), 1));
      const cells = [];
      for (let i = 0; i < weeksIn(a) * 7; i++) {
        const d = addDays(start, i);
        const items = list.filter((s) => sameDay(s.start, d)), closed = closedFor(d).length > 0, on = sameDay(d, sel);
        // Up to four dots, so a busy day never spills into the next; the day's list gives the count.
        const dots = items.slice(0, 4).map((s) => `<i class="${s.status === "cancelled" ? "cx" : ""}" style="--t:var(--t-${s.type})"></i>`).join("");
        cells.push(`<button type="button" class="pmc ${sameMonth(d, a) ? "" : "out"} ${sameDay(d, NOW) ? "today" : ""} ${on ? "on" : ""} ${closed ? "closed" : ""}" data-pmday="${ymd(d)}" aria-pressed="${on}" aria-label="${LONG[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}: ${closed ? `${closedLabel(closedFor(d)[0])}, ` : ""}${items.length ? plural(items.length, "class", "classes") : "no classes"}"><span class="n">${d.getDate()}</span><span class="pmdots" aria-hidden="true">${dots}</span></button>`);
      }
      return `<div class="pmonth" role="group" aria-label="Choose a day">${["M", "T", "W", "T", "F", "S", "S"].map((x, i) => `<span class="pmh" aria-hidden="true" title="${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]}">${x}</span>`).join("")}${cells.join("")}</div>`;
    }

    function bookedHTML(s) {
      const full = s.roster.length >= s.cap;
      return `<b class="${full ? "full" : ""}">${s.roster.length}/${s.cap}</b>${s.waitlist.length ? `<small>${s.waitlist.length} waiting</small>` : full ? "<small>Full</small>" : ""}`;
    }
    function rowHTML(s) {
      const mine = state.role === "instructor";
      const cx = s.status === "cancelled";
      const flags = !cx ? calendarFlags(s) : [];
      // Admins and Front of House see who teaches; instructors only see their own classes.
      const sub = mine
        ? esc(roomOrLoc(s.room))
        : `${instrLabel(s, { avatar: true })} · ${esc(roomOrLoc(s.room))}`;
      return `<button type="button" class="pmrow ${state.selected.has(s.id) ? "selected" : ""} ${cx ? "cx" : ""}" data-open="${s.id}" style="--t:var(--t-${s.type})">
        <span class="t"><b>${short(s.start)}</b><span>${mins(s)} min</span></span><span class="c" aria-hidden="true"></span>
        <span class="m"><b class="nm">${esc(TYPES[s.type].name)}</b><span class="s">${cx ? "Cancelled · " : ""}${sub}${flags.length ? ` · <span class="warn">${esc(flags[0])}</span>` : ""}</span></span>
        <span class="r">${cx ? "" : bookedHTML(s)}</span></button>`;
    }

    function phoneMonthHTML() {
      const d = chosenDay();
      const items = visibleSessions().filter((s) => sameDay(s.start, d)).sort((x, y) => x.start - y.start);
      const filtered = state.loc || state.instr || state.tod || state.q.trim() || state.types.size;
      const empty = closedFor(d).length ? "The studio is closed this day." : filtered ? "No classes match your filters on this day." : state.role === "instructor" ? "You're not teaching this day." : "No classes this day.";
      return gridHTML(d) +
        `<section class="pmday" aria-labelledby="pmTitle"><div class="pmhead"><h3 id="pmTitle">${sameDay(d, NOW) ? "Today" : `${LONG[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`}</h3><span class="muted">${items.length ? plural(items.length, "class", "classes") : ""}</span><button type="button" class="linkbtn" id="pmHours">Hour by hour</button>${closedTag(d)}</div>
        <div class="pmlist">${items.map(rowHTML).join("") || `<p class="pmempty">${empty}</p>`}</div></section>`;
    }

    function bindPhoneMonth() {
      document.querySelectorAll("[data-pmday]").forEach((b) => (b.onclick = () => { choose(fromYmdHm(b.dataset.pmday, "00:00")); render(); }));
      $("#pmHours").onclick = () => { state.view = "day"; render(); };
    }

    function deskMonthHTML() {
      const a = state.anchor, list = visibleSessions();
      const start = startOfWeek(new Date(a.getFullYear(), a.getMonth(), 1));
      const who = (s) => (state.role === "admin" || state.role === "foh" ? ` · ${s.instr ? esc(firstName(STAFF[s.instr])) : "TBC"}` : "");
      const cells = [];
      for (let i = 0; i < weeksIn(a) * 7; i++) {
        const d = addDays(start, i);
        const items = list.filter((s) => sameDay(s.start, d)).sort((x, y) => x.start - y.start);
        const shown = items.slice(0, 3);
        cells.push(`<button type="button" class="mc ${sameMonth(d, a) ? "" : "out"} ${sameDay(d, NOW) ? "today" : ""} ${closedCls(d)}" data-day="${ymd(d)}" aria-label="${fmtDay(d)}, ${closedFor(d).length ? `${closedLabel(closedFor(d)[0])}, ` : ""}${plural(items.length, "class", "classes")}">
          <span class="n">${d.getDate()}</span>${closedChip(d)}
          ${shown.map((s) => `<span class="mchip ${s.status === "cancelled" ? "cx" : ""}" style="--t:var(--t-${s.type})"><i></i><span><small class="mt">${short(s.start)}${who(s)}</small>${esc(TYPES[s.type].name)}</span></span>`).join("")}
          ${items.length > shown.length ? `<span class="more">+${items.length - shown.length} more</span>` : ""}
        </button>`);
      }
      return `<div class="month dmonth">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => `<div class="mh">${x}</div>`).join("")}${cells.join("")}</div>`;
    }

    const renderBeforeMonth = render;
    render = function () { // eslint-disable-line no-func-assign
      renderBeforeMonth();
      const canvas = $("#canvas");
      const on = isStaff() && state.page === "schedule" && state.view === "month" && phone();
      canvas?.classList.toggle("pmmode", on);
      if (state.page === "schedule" && state.view === "month" && !phone() && canvas) { canvas.innerHTML = deskMonthHTML(); return; }
      if (!on) return;
      canvas.innerHTML = phoneMonthHTML();
      $("#rangeLabel").textContent = `${MONTH_FULL[state.anchor.getMonth()]} ${state.anchor.getFullYear()}`;
      bindPhoneMonth();
    };
    window.addEventListener("resize", () => { if (isStaff() && state.page === "schedule" && state.view === "month") render(); });
  }
