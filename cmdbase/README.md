# CmdBase
npm install && npm run dev  -> http://localhost:3000

Guided flow: pick a language -> pick what you are doing (task, e.g. "print value") -> get the command.
A file sets its task with an optional "task" field (falls back to the first subfolder, else "other").

Each command is one JSON file: command/<language>/<subfolders...>/<name>.json
  { "title": "...", "command": "...", "description": "..." }

Chat commands are JSON too:
{"cmd":"save","path":"python/django/start_django","title":"Django - Start dev server","command":"python manage.py runserver","description":"Start Django development server (local)."}
Commands: start, languages, tasks, show, help, tree, list, mkdir, save, get, search, delete, clear

Typing works like tapping: "python", "print value", "python print value", "back", "start", "clear" (or any JSON command).
