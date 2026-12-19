# Run from inject.py after patch18 (uses its `s`, `once`, `swap`): the studio app's typeface.
# Headings, big numbers and the calendar's dates are set in Sora; everything else stays Inter.

swap('''family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap''',
     '''family=Inter:wght@400;500;600;700&family=Sora:wght@400;500;600;700&display=swap''')
swap('''  --display: "Space Grotesk", "Segoe UI", system-ui, sans-serif;''',
     '''  --display: "Sora", "Segoe UI", system-ui, sans-serif;''')
