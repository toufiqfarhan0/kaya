"""Read-only enforcement for agent-supplied and explorer Cypher.

Adapted from hydradb-oss-hack/hindsight_mcp/guard.py.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

LEADING_CLAUSES = frozenset({"MATCH", "OPTIONAL", "UNWIND", "RETURN", "WITH"})

MUTATION_KEYWORDS: dict[str, str] = {
    "CREATE": "CREATE writes nodes, relationships or indexes",
    "MERGE": "MERGE writes a node or relationship when it does not already exist",
    "DELETE": "DELETE removes data",
    "DETACH": "DETACH DELETE removes data",
    "SET": "SET writes properties or labels",
    "REMOVE": "REMOVE strips properties or labels",
    "DROP": "DROP destroys an index, constraint or graph object",
    "FOREACH": "FOREACH exists only to apply write clauses per element",
    "CALL": "CALL can invoke a procedure that writes; procedures are not exposed",
    "LOAD": "LOAD CSV ingests external data",
    "ALTER": "ALTER is an administrative write",
    "GRANT": "GRANT is an administrative write",
    "REVOKE": "REVOKE is an administrative write",
    "DENY": "DENY is an administrative write",
    "TERMINATE": "TERMINATE is an administrative command",
}

_KEYWORD_RE = re.compile(
    r"(?<![\w.$])(" + "|".join(sorted(MUTATION_KEYWORDS)) + r")(?![\w])",
    re.IGNORECASE,
)
_LEADING_RE = re.compile(r"[A-Za-z_]+")


@dataclass(frozen=True)
class Rejection:
    code: str
    message: str
    offset: int | None = None
    snippet: str | None = None

    def as_dict(self) -> dict[str, object]:
        out: dict[str, object] = {"code": self.code, "message": self.message}
        if self.offset is not None:
            out["offset"] = self.offset
        if self.snippet is not None:
            out["snippet"] = self.snippet
        return out

    def __str__(self) -> str:
        where = "" if self.offset is None else f" at offset {self.offset}"
        near = "" if self.snippet is None else f" near: {self.snippet!r}"
        return f"[{self.code}] {self.message}{where}{near}"


class UnsafeCypher(Exception):
    def __init__(self, rejection: Rejection) -> None:
        super().__init__(str(rejection))
        self.rejection = rejection


class UnterminatedLiteral(ValueError):
    pass


def blank_literals(cypher: str) -> str:
    out: list[str] = []
    i = 0
    n = len(cypher)
    while i < n:
        ch = cypher[i]
        if ch in "'\"":
            quote = ch
            out.append(" ")
            i += 1
            while i < n and cypher[i] != quote:
                step = 2 if cypher[i] == "\\" and i + 1 < n else 1
                out.append(" " * step)
                i += step
            if i >= n:
                raise UnterminatedLiteral(f"unterminated {quote} string literal")
            out.append(" ")
            i += 1
            continue
        if ch == "`":
            out.append(" ")
            i += 1
            while i < n:
                if cypher[i] == "`":
                    if i + 1 < n and cypher[i + 1] == "`":
                        out.append("  ")
                        i += 2
                        continue
                    break
                out.append(" ")
                i += 1
            if i >= n:
                raise UnterminatedLiteral("unterminated ` quoted identifier")
            out.append(" ")
            i += 1
            continue
        if cypher.startswith("//", i):
            while i < n and cypher[i] != "\n":
                out.append(" ")
                i += 1
            continue
        if cypher.startswith("/*", i):
            end = cypher.find("*/", i + 2)
            if end == -1:
                raise UnterminatedLiteral("unterminated /* block comment")
            end += 2
            out.append("".join("\n" if c == "\n" else " " for c in cypher[i:end]))
            i = end
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _snippet(cypher: str, offset: int, width: int = 48) -> str:
    start = max(0, offset - width // 3)
    end = min(len(cypher), offset + width)
    return cypher[start:end].replace("\n", " ").strip()


def check(cypher: str) -> Rejection | None:
    if not cypher or not cypher.strip():
        return Rejection("EMPTY", "the query is empty")
    try:
        code = blank_literals(cypher)
    except UnterminatedLiteral as exc:
        return Rejection("UNTERMINATED", f"{exc}; the query cannot be checked for writes and is refused")

    hit = _KEYWORD_RE.search(code)
    if hit is not None:
        word = hit.group(1).upper()
        return Rejection(
            "MUTATION",
            f"read-only endpoint: {MUTATION_KEYWORDS[word]}; remove {word}",
            offset=hit.start(),
            snippet=_snippet(cypher, hit.start()),
        )

    semi = code.find(";")
    if semi != -1 and code[semi + 1 :].strip():
        return Rejection(
            "MULTI_STATEMENT",
            "only one Cypher statement may be sent per call",
            offset=semi,
            snippet=_snippet(cypher, semi),
        )

    lead = _LEADING_RE.search(code)
    if lead is None:
        return Rejection("EMPTY", "the query contains no executable clause")
    word = lead.group(0).upper()
    if word not in LEADING_CLAUSES:
        allowed = ", ".join(sorted(LEADING_CLAUSES))
        return Rejection(
            "LEADING_CLAUSE",
            f"a read must begin with one of: {allowed}; got {word}",
            offset=lead.start(),
            snippet=_snippet(cypher, lead.start()),
        )
    return None


def assert_read_only(cypher: str) -> None:
    rejection = check(cypher)
    if rejection is not None:
        raise UnsafeCypher(rejection)


def is_read_only(cypher: str) -> bool:
    return check(cypher) is None
