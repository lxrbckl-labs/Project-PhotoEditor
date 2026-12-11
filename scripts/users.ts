/**
 * Accounts are made here, on the machine that runs Photo Editor: there is
 * no sign-up in the app, because it is private (friends and family).
 *
 *   pnpm users list
 *   pnpm users add <username> [display name...]
 *   pnpm users password <username>        a new password; signs them out
 *
 * New passwords are random and are written to accounts.txt in the data
 * folder (DATA_DIR, default ./data), readable only by you, never printed.
 * Hand each one to its person. Passwords change only here, never in the app.
 */
import { appendFileSync, chmodSync } from "node:fs"
import { randomInt } from "node:crypto"
import { join, resolve } from "node:path"

import { cleanUsername, hashPassword } from "../server/auth.ts"
import { cleanName, Library } from "../server/library.ts"

const dataDir = resolve(process.env.DATA_DIR ?? "data")
const library = new Library(join(dataDir, "photoeditor.db"))
const sheet = join(dataDir, "accounts.txt")

/** A password that is easy to type and hard to guess: four groups of five. */
function newPassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789"
  return Array.from({ length: 4 }, () =>
    Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join("")
  ).join("-")
}

/** Write a new password to the private sheet. */
function record(username: string, password: string, note: string) {
  appendFileSync(
    sheet,
    `${new Date().toISOString()}  ${note.padEnd(14)}  ${username}  ${password}\n`,
    { mode: 0o600 }
  )
  chmodSync(sheet, 0o600)
}

const [command, username, ...rest] = process.argv.slice(2)

try {
  if (command === "list") {
    const rows = library.db
      .prepare(
        "SELECT username, display_name AS name, created_at AS at FROM users ORDER BY id"
      )
      .all() as { username: string; name: string; at: number }[]
    if (rows.length === 0) console.log("No accounts yet.")
    for (const row of rows)
      console.log(
        `@${row.username.padEnd(20)} ${row.name.padEnd(24)} since ${new Date(row.at).toISOString().slice(0, 10)}`
      )
  } else if (command === "add") {
    const clean = cleanUsername(username)
    if (!clean)
      throw new Error(
        "A username is 3 to 32 letters, digits, dots, dashes or underscores."
      )
    const password = newPassword()
    const first = library.userCount() === 0
    const user = library.createUser(
      clean,
      await hashPassword(password),
      cleanName(rest.join(" ")) ?? clean
    )
    if (!user) throw new Error(`@${clean} already exists.`)
    record(user.username, password, "new account")
    console.log(
      `Made @${user.username}${first ? " (the first account: it takes the library saved before accounts)" : ""}.`
    )
    console.log(`Their password is in ${sheet}.`)
  } else if (command === "password") {
    const found = username ? library.login(username) : null
    if (!found) throw new Error(`No account @${username ?? ""}.`)
    const password = newPassword()
    library.setPassword(found.user.id, await hashPassword(password))
    library.deleteSessionsFor(found.user.id)
    record(found.user.username, password, "new password")
    console.log(
      `New password for @${found.user.username} is in ${sheet}; they are signed out everywhere.`
    )
  } else {
    console.log(
      "Usage:\n  pnpm users list\n  pnpm users add <username> [display name]\n  pnpm users password <username>"
    )
    process.exitCode = command ? 1 : 0
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  library.close()
}
