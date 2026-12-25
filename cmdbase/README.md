# CmdBase
npm install && npm run dev  -> http://localhost:3000

The sidebar and the option buttons both follow the folders in command/: open a folder to see its subfolders and commands.

Each command is one JSON file: command/<language>/<subfolders...>/<name>.json
  { "title": "...", "command": "...", "description": "..." }

Chat commands are JSON too:
{"cmd":"save","path":"python/django/start_django","title":"Django - Start dev server","command":"python manage.py runserver","description":"Start Django development server (local)."}
Commands: start, languages, tasks, show, help, tree, list, mkdir, save, get, search, delete, clear

Typing works like tapping: a folder or command name, "back", "start", "clear" (or any JSON command).

## Deploy to Netlify
1. Push this repo to GitHub.
2. In Netlify: Add new project -> Import an existing project -> pick the repo. Settings come from netlify.toml.
3. Project configuration -> Environment variables: add ADMIN_KEY (a long random password), then redeploy.
4. On the site, type: login <your ADMIN_KEY>. Now save / mkdir / delete work. "logout" removes it.

Anyone with the link can read commands, so never save passwords or tokens in them.

On Netlify, changes made in the app are kept in Netlify Blobs (not written back to GitHub).
They override files in command/ with the same path, even after a redeploy.
