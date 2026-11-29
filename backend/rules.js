// Starter rule set. These answer very common errors instantly and for free,
// before the cache or the AI is consulted. Add new rules here as you see
// patterns in real traffic. First match wins, so keep specific rules first.

// Rules only apply to short messages; long stack traces go to cache/AI.
export const RULE_MAX_CHARS = 400;

export const RULES = [
  {
    id: "windows-0x80070005",
    pattern: /0x80070005|access is denied/i,
    explanation: `What it means: Windows blocked the action because the account or process doesn't have permission (error 0x80070005, "Access is denied").

Try this:
1. Run the program or command as administrator (right-click, Run as administrator).
2. Check the file or folder permissions: right-click, Properties, Security, and make sure your account has the access it needs.
3. Temporarily pause antivirus or other security software that may be blocking it, then retry.
4. If it happens during Windows Update, run the Windows Update troubleshooter (Settings, System, Troubleshoot).`,
  },
  {
    id: "windows-0x8007000d",
    pattern: /0x8007000d/i,
    explanation: `What it means: Windows reports "The data is invalid" (0x8007000D). This usually points to corrupted update files or system files.

Try this:
1. Run the Windows Update troubleshooter (Settings, System, Troubleshoot, Other troubleshooters).
2. Open Command Prompt as administrator and run: sfc /scannow
3. Then run: DISM /Online /Cleanup-Image /RestoreHealth
4. Restart and try the update again.`,
  },
  {
    id: "windows-0x80070057",
    pattern: /0x80070057/i,
    explanation: `What it means: Windows reports "The parameter is incorrect" (0x80070057). A setting, path, or value passed to the operation isn't valid.

Try this:
1. Retry after restarting the computer.
2. If it happens during an update or backup, run: DISM /Online /Cleanup-Image /RestoreHealth then sfc /scannow (as administrator).
3. If it involves a disk or drive, check the drive for errors with chkdsk.
4. Check any recently changed settings, paths, or regional/date settings related to the task.`,
  },
  {
    id: "eaddrinuse",
    pattern: /\bEADDRINUSE\b|address already in use|port \d+ is already in use/i,
    explanation: `What it means: The port your app wants to listen on is already taken by another process.

Try this:
1. Find what is using the port. On Windows: netstat -ano | findstr :PORT. On macOS/Linux: lsof -i :PORT.
2. Stop that process (or the old copy of your app that is still running).
3. Or start your app on a different port.`,
  },
  {
    id: "econnrefused",
    pattern: /\bECONNREFUSED\b|connection refused/i,
    explanation: `What it means: The connection reached the machine, but nothing was listening on that address and port, so it was refused.

Try this:
1. Make sure the service or server you're connecting to is actually running.
2. Double-check the host and port in your configuration.
3. If it's local, check you're using the right address (localhost vs 127.0.0.1 vs a container or VM address).
4. Check a firewall isn't blocking the port.`,
  },
  {
    id: "etimedout",
    pattern: /\bETIMEDOUT\b|connection timed out|connect timed out|request timed out/i,
    explanation: `What it means: The other side didn't respond in time, so the connection gave up.

Try this:
1. Check your internet or network connection.
2. Check the server is up and reachable (try ping or opening it in a browser).
3. Check for a firewall, VPN, or proxy that may be blocking or slowing the connection.
4. Retry in a few minutes in case the server is overloaded.`,
  },
  {
    id: "dns-failure",
    pattern:
      /ERR_NAME_NOT_RESOLVED|DNS_PROBE_FINISHED|\bENOTFOUND\b|getaddrinfo|could not resolve host|name or service not known/i,
    explanation: `What it means: The name of the website or server couldn't be turned into an IP address (a DNS problem), or there's no internet connection.

Try this:
1. Check that you're online and the address is spelled correctly.
2. Restart your router and the device.
3. Flush the DNS cache. On Windows: ipconfig /flushdns.
4. Try a different DNS server (for example 8.8.8.8 or 1.1.1.1) in your network settings.`,
  },
  {
    id: "internet-disconnected",
    pattern: /ERR_INTERNET_DISCONNECTED|no internet connection/i,
    explanation: `What it means: The browser or app can't see an internet connection.

Try this:
1. Check Wi-Fi or the network cable and make sure you're connected.
2. Restart your router and your device.
3. Run the network troubleshooter in your system settings.
4. Try another network to see if the problem is just this one.`,
  },
  {
    id: "enoent",
    pattern: /\bENOENT\b|no such file or directory|cannot find the (file|path) specified/i,
    explanation: `What it means: The file or folder the program is looking for doesn't exist at that location.

Try this:
1. Check the path for typos and for the correct case (Linux and macOS are case sensitive).
2. Confirm the file exists and you're running the command from the folder you expect.
3. If a build or install step should have created it, run that step again.
4. For "npm ENOENT" errors, make sure package.json is in the current folder.`,
  },
  {
    id: "eacces-eperm",
    pattern: /\bEACCES\b|\bEPERM\b|permission denied|operation not permitted/i,
    explanation: `What it means: The operating system refused the action because your account doesn't have permission.

Try this:
1. Check the permissions of the file or folder and make sure your user can read and write it.
2. Run with the necessary privileges (administrator on Windows, or sudo on Linux/macOS), only if you trust the command.
3. Make sure no other program has the file locked or open.
4. Avoid installing tools globally with sudo when you can; fix the folder ownership instead.`,
  },
  {
    id: "enospc",
    pattern: /\bENOSPC\b|no space left on device|not enough space on the disk|disk (is )?full/i,
    explanation: `What it means: The drive has run out of free space, or has run out of file watchers/inodes.

Try this:
1. Free up disk space: delete temporary files, empty the recycle bin, and clear old downloads or logs.
2. Check what is using space (Storage settings on Windows, or df -h and du on Linux/macOS).
3. On Linux, if the message mentions "watchers" (ENOSPC with inotify), increase fs.inotify.max_user_watches.`,
  },
  {
    id: "ssl-certificate",
    pattern:
      /ERR_CERT_|SSL certificate problem|certificate (has expired|verify failed)|unable to verify the first certificate|self[- ]signed certificate/i,
    explanation: `What it means: The secure (HTTPS) connection couldn't be trusted because the website's certificate is expired, mismatched, self-signed, or not trusted by your device.

Try this:
1. Check your computer's date and time are correct. A wrong clock is a very common cause.
2. Try another network. Some public Wi-Fi, proxies, and antivirus tools interfere with certificates.
3. If it's your own site, renew or replace the certificate and make sure the full certificate chain is installed.
4. Don't bypass the warning on sites that handle logins or payments.`,
  },
  {
    id: "node-module-missing",
    pattern: /Cannot find module|MODULE_NOT_FOUND|Module not found: Error/i,
    explanation: `What it means: Node.js or your bundler can't find a package or file that your code imports.

Try this:
1. Run npm install (or yarn / pnpm install) in the project folder.
2. Check the import path and spelling, including upper and lower case.
3. If it's a package, make sure it's listed in package.json (npm install package-name).
4. If problems persist, delete node_modules and the lock file, then install again.`,
  },
  {
    id: "python-module-missing",
    pattern: /ModuleNotFoundError|No module named/i,
    explanation: `What it means: Python can't find a module you're importing. It's usually not installed in the Python environment you're running.

Try this:
1. Install it with pip: python -m pip install module-name (using the same Python you run your script with).
2. Check you've activated the right virtual environment.
3. Check the module name for typos; the pip package name and import name can differ.`,
  },
  {
    id: "http-502-503-504",
    pattern: /\b(502 bad gateway|503 service unavailable|504 gateway time-?out)\b/i,
    explanation: `What it means: A server in between (gateway or proxy) couldn't get a good answer from the server behind it. The problem is usually on the website's side, or temporary.

Try this:
1. Wait a few minutes and refresh.
2. Check whether the site or service has a status page reporting an outage.
3. If it's your own service, check the backend is running and healthy, and look at the proxy and application logs.`,
  },
  {
    id: "http-500",
    pattern: /\b500 internal server error\b/i,
    explanation: `What it means: The server hit an unexpected problem while handling your request. It's a server-side error, not a mistake in your browser.

Try this:
1. Refresh the page or retry after a minute.
2. If it keeps happening, contact the site or service owner.
3. If it's your own server, check the application logs for the underlying exception.`,
  },
  {
    id: "http-403",
    pattern: /\b403 forbidden\b/i,
    explanation: `What it means: The server understood the request but refuses to allow it. You're usually not signed in with the right account or don't have permission.

Try this:
1. Make sure you're signed in with an account that has access.
2. Check the address; some servers return 403 instead of 404 for restricted areas.
3. If it's your own server, check file permissions, access rules, and API keys.
4. A VPN or blocked region can also cause 403.`,
  },
  {
    id: "http-404",
    pattern: /\b404 not found\b|\bHTTP 404\b/i,
    explanation: `What it means: The server can't find the page or resource at that address.

Try this:
1. Check the address for typos.
2. The page may have moved or been deleted; try the site's homepage or search.
3. If it's your own app, check the route or file path exists and the server was restarted after changes.`,
  },
];

export function matchRule(redacted) {
  if (redacted.length > RULE_MAX_CHARS) return null;
  for (const rule of RULES) {
    if (rule.pattern.test(redacted)) return rule;
  }
  return null;
}
