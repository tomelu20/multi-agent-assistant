"""Clientul Claude (Anthropic) partajat de toți agenții + calculul costului aproximativ."""
from functools import lru_cache

import anthropic

from config import settings

# Prețuri USD per 1M tokeni (Claude Opus 5.5). Folosite pentru formula de cost din teză:
#   C = T_input * P_input + T_output * P_output
# Scrierile în cache costă 1.25x prețul de input, citirile din cache 0.05x.
MODEL_PRICING_PER_MTOK = {
    "claude-opus-5-5": {"input": 4.00, "output": 20.00},
    "claude-sonnet-5-5": {"input": 2.00, "output": 10.00},
    "claude-haiku-5-5": {"input": 0.10, "output": 0.50},
}
CACHE_WRITE_MULTIPLIER = 1.25
CACHE_READ_MULTIPLIER = 0.05


@lru_cache()
def get_client() -> anthropic.Anthropic:
    # Fără cheie explicită, SDK-ul caută ANTHROPIC_API_KEY în mediu
    # (main.py încarcă .env cu load_dotenv) sau profilul `ant auth login`.
    if settings.ANTHROPIC_API_KEY:
        return anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY)
    return anthropic.Anthropic()


def estimate_cost_usd(model: str, usage) -> float:
    """Costul aproximativ al unui apel, din câmpurile `usage` ale răspunsului."""
    pricing = MODEL_PRICING_PER_MTOK.get(model) or MODEL_PRICING_PER_MTOK["claude-opus-5-5"]
    input_tokens = getattr(usage, "input_tokens", 0) or 0
    output_tokens = getattr(usage, "output_tokens", 0) or 0
    cache_write = getattr(usage, "cache_creation_input_tokens", 0) or 0
    cache_read = getattr(usage, "cache_read_input_tokens", 0) or 0

    input_cost = (
        input_tokens
        + cache_write * CACHE_WRITE_MULTIPLIER
        + cache_read * CACHE_READ_MULTIPLIER
    ) * pricing["input"]
    output_cost = output_tokens * pricing["output"]
    return round((input_cost + output_cost) / 1_000_000, 6)
