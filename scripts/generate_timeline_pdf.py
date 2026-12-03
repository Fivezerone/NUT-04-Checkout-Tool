import os
import zlib

def build_pdf(filename):
    # Dimensions: A4 Landscape = 841.89 x 595.28 points
    width = 842
    height = 595

    # Content stream building
    stream_lines = []

    def rgb(r, g, b):
        return f"{r/255:.3f} {g/255:.3f} {b/255:.3f}"

    def rect(x, y, w, h, fill_rgb=None, stroke_rgb=None, stroke_w=1):
        cmds = []
        if stroke_rgb:
            cmds.append(f"{rgb(*stroke_rgb)} RG {stroke_w} w")
        if fill_rgb:
            cmds.append(f"{rgb(*fill_rgb)} rg")
        cmds.append(f"{x:.1f} {y:.1f} {w:.1f} {h:.1f} re")
        if fill_rgb and stroke_rgb:
            cmds.append("B")
        elif fill_rgb:
            cmds.append("f")
        elif stroke_rgb:
            cmds.append("S")
        return " ".join(cmds)

    def text(x, y, font, size, txt, color=(0,0,0)):
        txt_escaped = txt.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
        return f"BT /{font} {size} Tf {rgb(*color)} rg 1 0 0 1 {x:.1f} {y:.1f} Tm ({txt_escaped}) Tj ET"

    def diamond(cx, cy, r, fill_rgb=(185, 28, 28), stroke_rgb=(255, 255, 255), num=None):
        cmds = [
            f"{rgb(*stroke_rgb)} RG 1 w {rgb(*fill_rgb)} rg",
            f"{cx:.1f} {cy+r:.1f} m {cx+r:.1f} {cy:.1f} l {cx:.1f} {cy-r:.1f} l {cx-r:.1f} {cy:.1f} l h B"
        ]
        if num is not None:
            txt_escaped = str(num)
            cmds.append(f"BT /F2 6 Tf 1 1 1 rg 1 0 0 1 {cx-2:.1f} {cy-2:.1f} Tm ({txt_escaped}) Tj ET")
        return " ".join(cmds)

    # 1. Background
    stream_lines.append(rect(0, 0, width, height, fill_rgb=(253, 253, 252)))

    # 2. Header Area
    stream_lines.append(text(28, 565, "F2", 15, "NutriScore Kenya (NUT-04): 8-Week Research Timeline & Workplan", color=(10, 50, 45)))
    stream_lines.append(text(28, 550, "F1", 8, "Version 2.0 (Facilitator Review & Fieldwork Protocol) | Fri 20 Nov 2026 to Fri 15 Jan 2027 | Alex Kibet, Project Lead | Standalone Android App Pivot", color=(70, 80, 75)))

    # 3. Gantt Chart Layout
    # Left column: labels (width 210)
    # Right column: 8 weeks (width 576, each week = 72 pt)
    chart_x = 28
    label_w = 215
    grid_x = chart_x + label_w  # 243
    grid_w = 572
    col_w = grid_w / 8.0  # 71.5 pt per week
    top_y = 538
    row_h = 16.5

    # Month Header Bar
    # Weeks 1-2: Nov (2 wks = 143pt)
    # Weeks 3-6: Dec (4 wks = 286pt)
    # Weeks 7-8: Jan (2 wks = 143pt)
    stream_lines.append(rect(grid_x, top_y - 12, 143, 12, fill_rgb=(14, 58, 52), stroke_rgb=(255, 255, 255), stroke_w=0.5))
    stream_lines.append(text(grid_x + 40, top_y - 9, "F2", 7.5, "NOVEMBER 2026", color=(255, 255, 255)))

    stream_lines.append(rect(grid_x + 143, top_y - 12, 286, 12, fill_rgb=(10, 45, 40), stroke_rgb=(255, 255, 255), stroke_w=0.5))
    stream_lines.append(text(grid_x + 143 + 110, top_y - 9, "F2", 7.5, "DECEMBER 2026", color=(255, 255, 255)))

    stream_lines.append(rect(grid_x + 429, top_y - 12, 143, 12, fill_rgb=(14, 58, 52), stroke_rgb=(255, 255, 255), stroke_w=0.5))
    stream_lines.append(text(grid_x + 429 + 48, top_y - 9, "F2", 7.5, "JANUARY 2027", color=(255, 255, 255)))

    # Weeks Header
    weeks_info = [
        ("W1 (Nov 20-27)", "Review"),
        ("W2 (Nov 28-Dec 4)", "Pilot"),
        ("W3 (Dec 5-11)", "Survey Open"),
        ("W4 (Dec 12-18)", "Store Audits"),
        ("W5 (Dec 19-25)", "Interviews"),
        ("W6 (Dec 26-Jan 1)", "Holiday / Lock"),
        ("W7 (Jan 2-8)", "Synthesis"),
        ("W8 (Jan 9-15)", "Closure"),
    ]
    for i, (w_title, w_sub) in enumerate(weeks_info):
        wx = grid_x + i * col_w
        stream_lines.append(rect(wx, top_y - 25, col_w, 13, fill_rgb=(235, 240, 238), stroke_rgb=(210, 220, 215), stroke_w=0.5))
        stream_lines.append(text(wx + 4, top_y - 20, "F2", 6.5, w_title, color=(20, 40, 35)))
        stream_lines.append(text(wx + 4, top_y - 24, "F1", 5.5, w_sub, color=(80, 95, 90)))

    # Tasks / Rows
    tasks = [
        ("0. Gate A Plan & Instrument Submission", "Due Sat 21 Nov 17:00 EAT", 0.0, 0.25, (14, 58, 52)),
        ("1. Facilitator Review & Governance", "Review gate, no participant contact", 0.25, 1.0, (40, 110, 95)),
        ("2. Instrument Pilot Testing & Calibration", "1-2 interviews, 3-5 surveys, log update", 1.0, 0.7, (217, 119, 6)),
        ("3. Pilot Revision Approval & Clearance", "Gate A sign-off to enter the field", 1.7, 0.3, (124, 58, 237)),
        ("4a. Fieldwork: Survey Distribution", "Mobile survey open; target 30, min 20", 2.0, 2.0, (13, 148, 136)),
        ("4b. Fieldwork: In-Store Supermarket Audits", "CameraX scan speed & barcode hit rates", 2.8, 1.2, (16, 185, 129)),
        ("4c. Fieldwork: In-Depth Interviews", "5-8 patients/caregivers + dietitian", 3.8, 1.2, (37, 99, 235)),
        ("5a. Data Lock & Holiday Buffer", "Audio scrubbing & transcript clean", 5.0, 1.0, (148, 163, 184)),
        ("5b. Thematic Coding & Technical Spec", "Calibrate Android MVP specifications", 6.0, 1.0, (15, 118, 110)),
        ("6. Final Research Synthesis & Presentation", "Gate B closure & slide presentation", 7.0, 1.0, (15, 23, 42)),
        ("Desk Research & Benchmark Curation", "Open Food Facts, Yuka & MOH guidance", 0.3, 3.7, (100, 116, 139)),
    ]

    chart_start_y = top_y - 30
    for idx, (t_name, t_sub, start_w, dur_w, bar_color) in enumerate(tasks):
        ry = chart_start_y - idx * row_h
        # Row zebra background
        bg_c = (255, 255, 255) if idx % 2 == 0 else (248, 249, 247)
        stream_lines.append(rect(chart_x, ry - row_h + 3, label_w + grid_w, row_h, fill_rgb=bg_c, stroke_rgb=(235, 238, 235), stroke_w=0.4))
        
        # Grid vertical lines
        for i in range(9):
            stream_lines.append(rect(grid_x + i * col_w, ry - row_h + 3, 0.1, row_h, stroke_rgb=(225, 230, 225), stroke_w=0.3))

        # Text labels
        stream_lines.append(text(chart_x + 4, ry - 6, "F2", 6.8, t_name, color=(15, 25, 20)))
        stream_lines.append(text(chart_x + 4, ry - 12.5, "F3", 5.5, t_sub, color=(100, 110, 105)))

        # Gantt Bar
        bx = grid_x + start_w * col_w
        bw = max(dur_w * col_w, 8)
        by = ry - row_h + 5
        bh = row_h - 4
        stream_lines.append(rect(bx, by, bw, bh, fill_rgb=bar_color, stroke_rgb=(255, 255, 255), stroke_w=0.5))

    # Milestones Track on Chart
    milestone_pts = [
        (0.15, 1),  # Sat 21 Nov 17:00
        (1.0, 2),   # Fri 27 Nov
        (2.0, 3),   # Fri 4 Dec
        (4.0, 4),   # Fri 18 Dec
        (5.0, 5),   # Wed 23 Dec
        (7.0, 6),   # Fri 8 Jan
        (8.0, 7)    # Fri 15 Jan
    ]
    ms_y = chart_start_y - len(tasks) * row_h - 2
    stream_lines.append(text(chart_x + 4, ms_y - 2, "F2", 7, "Key Decision Milestones", color=(185, 28, 28)))
    for w_pos, m_num in milestone_pts:
        cx = grid_x + w_pos * col_w
        if cx > grid_x + grid_w - 5:
            cx = grid_x + grid_w - 5
        stream_lines.append(diamond(cx, ms_y, 4.5, num=m_num))

    # Divider line
    div_y = ms_y - 14
    stream_lines.append(rect(chart_x, div_y, label_w + grid_w, 0.8, fill_rgb=(180, 190, 185)))

    # Lower Section: Milestones & Contingencies Table
    box_top_y = div_y - 6
    col_split_x = 425

    # Left Column: Milestones Description
    stream_lines.append(text(chart_x, box_top_y, "F2", 8.5, "Key Milestones & Decision Gates", color=(10, 45, 40)))
    ms_text = [
        ("1. Sat 21 Nov, 17:00", "Gate A Hand-in: Plan, survey link, timeline, and toolkits submitted."),
        ("2. Fri 27 Nov, 17:00", "Facilitator feedback received; ethics checklist verified. Pilot clearance."),
        ("3. Fri 4 Dec, 17:00", "Pilot-Test Revision Log approved; formal clearance to enter field."),
        ("4. Fri 18 Dec, 17:00", "Survey lock (target 20-30 responses) and supermarket barcode audits complete."),
        ("5. Wed 23 Dec, 17:00", "In-depth qualitative interviews complete (5-8 participants). Audio logged."),
        ("6. Fri 8 Jan, 17:00", "Thematic coding complete; Android MVP specifications calibrated."),
        ("7. Fri 15 Jan, 17:30", "Final Research Synthesis Report submitted; Gate B presentation to panel.")
    ]
    for idx, (m_tag, m_desc) in enumerate(ms_text):
        my = box_top_y - 12 - idx * 11
        stream_lines.append(text(chart_x + 4, my, "F2", 6.2, m_tag, color=(185, 28, 28)))
        stream_lines.append(text(chart_x + 72, my, "F1", 6.2, m_desc, color=(30, 40, 35)))

    # Right Column: Contingency Protocols & Operational Guardrails
    stream_lines.append(text(col_split_x, box_top_y, "F2", 8.5, "Operational Contingencies & Ethics Guardrails", color=(10, 45, 40)))
    contingencies = [
        ("- Low Survey Response (<20 by Dec 16):", "Activate outpatient clinic patient desks and alumni forums."),
        ("- Delayed Facilitator Clearance (>Nov 27):", "Compress pilot testing window to 3 days; protect fieldwork days."),
        ("- Holiday Buffer (Dec 24 - Jan 1):", "All live interviews conclude by Dec 23; async transcription only."),
        ("- Interview Cancellations / No-shows:", "Maintain 3 reserve participants (2 caregivers, 1 clinical dietitian)."),
        ("- Data Privacy Protocol (KDPA 2019):", "Synthetic IDs only; raw audio permanently scrubbed by 1 Jan 2027."),
        ("- Barcode Catalog Misses (>30% in store):", "Log unindexed SKUs for crowd photo ingestion workflow calibration.")
    ]
    for idx, (c_tag, c_desc) in enumerate(contingencies):
        cy = box_top_y - 12 - idx * 11
        stream_lines.append(text(col_split_x + 4, cy, "F2", 6.2, c_tag, color=(14, 58, 52)))
        stream_lines.append(text(col_split_x + 130, cy, "F1", 6.2, c_desc, color=(40, 50, 45)))

    # Footer Notice
    stream_lines.append(rect(chart_x, 14, label_w + grid_w, 14, fill_rgb=(240, 244, 242), stroke_rgb=(210, 220, 215), stroke_w=0.4))
    stream_lines.append(text(chart_x + 6, 18, "F3", 5.8, "Research Integrity Standard: Plan, not findings. No participants have been contacted prior to Gate A approval. All sample sizes are targets, not results.", color=(70, 80, 75)))
    stream_lines.append(text(620, 18, "F2", 5.8, "AfyaVentures Health Innovation Residency · Kenya 2026-2027", color=(14, 58, 52)))

    # Compile stream
    content_data = "\n".join(stream_lines).encode('latin1')
    compressed_content = zlib.compress(content_data)

    # PDF Object Assembly
    objs = []
    # 1 0 obj: Catalog
    objs.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    # 2 0 obj: Pages
    objs.append(b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n")
    # 3 0 obj: Page
    objs.append(f"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width} {height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >> >>\nendobj\n".encode('latin1'))
    # 4 0 obj: Content Stream
    objs.append(f"4 0 obj\n<< /Length {len(compressed_content)} /Filter /FlateDecode >>\nstream\n".encode('latin1') + compressed_content + b"\nendstream\nendobj\n")
    # Fonts
    objs.append(b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n")
    objs.append(b"6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n")
    objs.append(b"7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>\nendobj\n")

    # Write PDF with xref
    header = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
    body = b"".join(objs)
    
    xref_offsets = [0]
    curr_offset = len(header)
    for obj in objs:
        xref_offsets.append(curr_offset)
        curr_offset += len(obj)

    xref = f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n".encode('latin1')
    for offset in xref_offsets[1:]:
        xref += f"{offset:010d} 00000 n \n".encode('latin1')

    trailer = f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{curr_offset}\n%%EOF\n".encode('latin1')

    with open(filename, 'wb') as f:
        f.write(header + body + xref + trailer)

    print(f"Successfully generated {filename} ({os.path.getsize(filename)} bytes)")

if __name__ == '__main__':
    target = os.path.abspath("Docs/Drafts/Research_Timeline_NutriScore.pdf")
    build_pdf(target)
