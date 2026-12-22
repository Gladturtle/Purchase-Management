"""Change the owner account's name, login email and password.

Run from the project folder:   python backend/set_owner.py

The password is typed without being shown and is stored hashed, never in
plain text. Changing it signs the owner out on every device.
"""
import getpass
import os
import re
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from backend.server import DB, hash_password  # noqa: E402

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

db = sqlite3.connect(DB, timeout=15)
owners = db.execute("SELECT id, name, email FROM users WHERE role='owner'").fetchall()
if not owners:
    sys.exit("No owner account found.")
if len(owners) > 1:
    for i, (_, name, email) in enumerate(owners, 1):
        print(f"{i}. {name} <{email}>")
    owner_id, cur_name, cur_email = owners[int(input("Which owner? ")) - 1]
else:
    owner_id, cur_name, cur_email = owners[0]

print(f"Owner account: {cur_name} <{cur_email}>  (press Enter to keep a value)")
name = input(f"Name [{cur_name}]: ").strip() or cur_name
email = (input(f"Login email [{cur_email}]: ").strip() or cur_email).lower()
if not EMAIL_RE.match(email):
    sys.exit("That is not a valid email address. Nothing was changed.")
if db.execute(
    "SELECT 1 FROM users WHERE email=? AND id!=?", (email, owner_id)
).fetchone():
    sys.exit("Another account already uses that email. Nothing was changed.")

while True:
    password = getpass.getpass("New password (min 12 characters): ")
    if len(password) < 12:
        print("Too short - use at least 12 characters.")
        continue
    if password != getpass.getpass("Repeat new password: "):
        print("The passwords didn't match, try again.")
        continue
    break

with db:
    db.execute(
        "UPDATE users SET name=?, email=?, password_hash=?, failed_attempts=0, locked_until=NULL WHERE id=?",
        (name, email, hash_password(password), owner_id),
    )
    db.execute("UPDATE sessions SET revoked=1 WHERE user_id=?", (owner_id,))
print(f"Done. Log in as {email} with the new password.")
