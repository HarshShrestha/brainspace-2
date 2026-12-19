"""Conservative public-page text extraction.

Every hop is validated: HTTP(S) on standard ports only, every DNS answer must be a public
address, and the socket connects to the vetted IP (TLS still verifies the hostname). This is
defense in depth; production deployments must also block private ranges at the network layer.
"""

import codecs
import http.client
import ipaddress
import json
import re
import socket
import ssl
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

from .chunking import normalize
from .errors import RagError
from .limits import FETCH_TIMEOUT_SECONDS, MAX_PAGE_BYTES, MAX_REDIRECTS, MAX_SOURCE_CHARS, MIN_SOURCE_CHARS

# Never readable text.
CODE_TAGS = {"script", "style", "noscript", "template", "svg", "iframe", "canvas"}
# Page chrome; dropped only while enough article text remains. <form> is deliberately absent:
# some frameworks wrap the entire page in a single form.
CHROME_TAGS = CODE_TAGS | {"nav", "footer", "header", "aside", "select", "button", "textarea"}
# E-commerce / heavy site chrome tags for aggressive stripping
ECOMMERCE_CHROME_TAGS = CHROME_TAGS | {
    "form", "input", "option", "optgroup", "datalist", "menu", "dialog",
    "banner", "complementary", "contentinfo", "search", "navigation"
}
# NAT64 prefixes embed an IPv4 destination in their low 32 bits.
NAT64 = (ipaddress.ip_network("64:ff9b::/96"), ipaddress.ip_network("64:ff9b:1::/48"))
REDIRECTS = {301, 302, 303, 307, 308}


def is_public_address(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif any(ip in net for net in NAT64):
            ip = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
    return ip.is_global and not ip.is_multicast


class _TextParser(HTMLParser):
    def __init__(self, blocked: set[str]) -> None:
        super().__init__(convert_charrefs=True)
        self.blocked = blocked
        self.depth = 0
        self.parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag in self.blocked:
            self.depth += 1

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        if tag in self.blocked and self.depth:
            self.depth -= 1

    def handle_data(self, data):
        if not self.depth:
            self.parts.append(data)


def extract_structured_data(html: str) -> str:
    """Extract structured data from JSON-LD and microdata. Returns formatted text or empty string."""
    parts: list[str] = []

    # JSON-LD extraction
    json_ld_pattern = re.compile(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)
    for match in json_ld_pattern.finditer(html):
        try:
            data = json.loads(match.group(1).strip())
            items = data if isinstance(data, list) else [data]
            for item in items:
                if isinstance(item, dict):
                    # Handle Product, Article, etc.
                    if item.get("@type") in ("Product", "Article", "BlogPosting", "NewsArticle", "WebPage"):
                        parts.append(_format_structured_item(item))
        except (json.JSONDecodeError, AttributeError):
            continue

    # Microdata extraction (basic: itemprop attributes)
    microdata_pattern = re.compile(r'itemprop=["\']([^"\']+)["\'][^>]*>([^<]+)<', re.IGNORECASE)
    microdata_props: dict[str, list[str]] = {}
    for match in microdata_pattern.finditer(html):
        prop, value = match.groups()
        value = value.strip()
        if value and len(value) > 2:
            microdata_props.setdefault(prop, []).append(value)

    if microdata_props:
        for prop, values in microdata_props.items():
            unique_vals = list(dict.fromkeys(values))[:3]  # dedupe, max 3
            parts.append(f"{prop}: {'; '.join(unique_vals)}")

    return "\n".join(parts)


def _format_structured_item(item: dict) -> str:
    """Format a structured data item (Product, Article, etc.) as readable text."""
    lines: list[str] = []
    type_ = item.get("@type", "Item")
    lines.append(f"Type: {type_}")

    # Common fields
    for field in ("name", "headline", "title", "description", "brand", "model", "sku", "category"):
        val = item.get(field)
        if val:
            if isinstance(val, dict) and "name" in val:
                val = val["name"]
            lines.append(f"{field.capitalize()}: {val}")

    # Offers (price, availability)
    offers = item.get("offers")
    if offers:
        offer_list = offers if isinstance(offers, list) else [offers]
        for offer in offer_list:
            if isinstance(offer, dict):
                for field in ("price", "priceCurrency", "availability", "seller"):
                    val = offer.get(field)
                    if val:
                        lines.append(f"offer.{field}: {val}")

    # Aggregate rating
    rating = item.get("aggregateRating")
    if rating and isinstance(rating, dict):
        for field in ("ratingValue", "reviewCount", "bestRating", "worstRating"):
            val = rating.get(field)
            if val:
                lines.append(f"rating.{field}: {val}")

    return " | ".join(lines)


def html_to_text(html: str) -> str:
    """Extract structured data first, then drop page chrome; if that leaves too little text, keeps all but code."""
    # First, try to extract structured data (JSON-LD, microdata)
    structured = extract_structured_data(html)
    if len(structured) >= MIN_SOURCE_CHARS:
        return structured[:MAX_SOURCE_CHARS]

    # Fallback: aggressive chrome stripping for heavy sites, then standard
    text = ""
    for blocked in (ECOMMERCE_CHROME_TAGS, CHROME_TAGS, CODE_TAGS):
        parser = _TextParser(blocked)
        parser.feed(html)
        parser.close()
        text = normalize(" ".join(parser.parts))
        if len(text) >= MIN_SOURCE_CHARS:
            break

    # Combine structured data with extracted text if both exist
    if structured and text:
        return (structured + "\n\n" + text)[:MAX_SOURCE_CHARS]
    return text[:MAX_SOURCE_CHARS]


def charset_of(content_type: str | None) -> str:
    match = re.search(r"charset=[\"']?([\w.:-]+)", content_type or "", re.I)
    if match:
        try:
            return codecs.lookup(match.group(1)).name
        except LookupError:
            pass
    return "utf-8"


def _validated_target(url: str) -> tuple:
    try:
        parts = urlsplit(url)
        default_port = 443 if parts.scheme == "https" else 80
        port = parts.port or default_port
        if (
            parts.scheme not in ("http", "https")
            or not parts.hostname
            or parts.username is not None
            or parts.password is not None
            or port != default_port
        ):
            raise ValueError
        host = parts.hostname.encode("idna").decode("ascii")
    except (ValueError, UnicodeError):
        raise RagError(400, "Only public http(s) pages on standard ports can be read.") from None
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    except OSError:
        raise RagError(422, "The source's address could not be resolved. Try pasting its text instead.") from None
    if not addresses or not all(is_public_address(a) for a in addresses):
        raise RagError(400, "Private or reserved network addresses cannot be read.")
    return parts, host, port, sorted(addresses)[0]


def fetch_public_text(source_url: str) -> str:
    current = source_url
    for _ in range(MAX_REDIRECTS + 1):
        parts, host, port, address = _validated_target(current)
        connection = http.client.HTTPConnection(host, port, timeout=FETCH_TIMEOUT_SECONDS)
        try:
            sock = socket.create_connection((address, port), timeout=FETCH_TIMEOUT_SECONDS)
            if parts.scheme == "https":
                sock = ssl.create_default_context().wrap_socket(sock, server_hostname=host)
            connection.sock = sock
            path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
            connection.request(
                "GET",
                path,
                headers={
                    "Host": host,
                    "Accept": "text/html,text/plain;q=0.9",
                    "Accept-Encoding": "identity",
                    "User-Agent": "BrainSpaceIndexer/2.0 (+read-only)",
                },
            )
            response = connection.getresponse()
            location = response.getheader("Location")
            if response.status in REDIRECTS and location:
                current = urljoin(current, location)
                continue
            if not 200 <= response.status < 300:
                raise RagError(422, "The page isn't publicly accessible. Try pasting its text instead.")
            content_type = response.getheader("Content-Type") or ""
            media_type = content_type.split(";", 1)[0].strip().lower()
            if media_type not in ("text/html", "text/plain"):
                raise RagError(422, "Only HTML and plain-text pages can be read. Paste the document or transcript text instead.")
            body = response.read(MAX_PAGE_BYTES + 1)
            if len(body) > MAX_PAGE_BYTES:
                raise RagError(422, "The page is too large. Try pasting the relevant text instead.")
        except RagError:
            raise
        except (OSError, http.client.HTTPException, ValueError):
            raise RagError(422, "The page couldn't be read safely. Try pasting its text instead.") from None
        finally:
            connection.close()
        text = body.decode(charset_of(content_type), errors="replace")
        text = html_to_text(text) if media_type == "text/html" else normalize(text)
        return text[:MAX_SOURCE_CHARS]
    raise RagError(422, "The page redirected too many times.")
