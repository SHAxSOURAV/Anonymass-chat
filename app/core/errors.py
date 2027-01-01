"""RFC 9457 Problem Details (application/problem+json) errors and FastAPI handlers."""

import logging
from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.error_codes import ErrorCode

logger = logging.getLogger(__name__)
PROBLEM_MEDIA_TYPE = "application/problem+json"


class ProblemException(Exception):
    def __init__(
        self,
        *,
        status_code: int,
        error_code: str,
        detail: str,
        title: str | None = None,
        errors: list[dict[str, Any]] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.error_code = error_code
        self.detail = detail
        self.title = title or _default_title(status_code)
        self.errors = errors
        self.headers = headers


def _default_title(status_code: int) -> str:
    try:
        return HTTPStatus(status_code).phrase
    except ValueError:
        return "Error"


def _request_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def problem_response(
    request: Request,
    *,
    status_code: int,
    error_code: str,
    detail: str,
    title: str | None = None,
    errors: list[dict[str, Any]] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    slug = error_code.lower().replace("_", "-")
    body: dict[str, Any] = {
        "type": f"https://duochat.local/problems/{slug}",
        "title": title or _default_title(status_code),
        "status": status_code,
        "detail": detail,
        "instance": request.url.path,
        "error_code": error_code,
    }
    req_id = _request_id(request)
    if req_id:
        body["request_id"] = req_id
    if errors:
        body["errors"] = errors
    resp_headers = dict(headers) if headers else {}
    if req_id:
        resp_headers.setdefault("X-Request-ID", req_id)
    return JSONResponse(
        status_code=status_code,
        content=body,
        media_type=PROBLEM_MEDIA_TYPE,
        headers=resp_headers,
    )


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ProblemException)
    async def handle_problem(request: Request, exc: ProblemException) -> JSONResponse:
        return problem_response(
            request,
            status_code=exc.status_code,
            error_code=exc.error_code,
            detail=exc.detail,
            title=exc.title,
            errors=exc.errors,
            headers=exc.headers,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = f"HTTP_{exc.status_code}"
        detail = _default_title(exc.status_code)
        if isinstance(exc.detail, dict):
            code = str(exc.detail.get("error_code") or code)
            detail = str(exc.detail.get("detail") or detail)
        elif isinstance(exc.detail, str) and exc.detail.strip():
            detail = exc.detail.strip()
        hdrs = dict(exc.headers) if exc.headers else None
        return problem_response(
            request,
            status_code=exc.status_code,
            error_code=code,
            detail=detail,
            headers=hdrs,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        formatted = [
            {
                "field": ".".join(str(part) for part in err.get("loc", ())),
                "message": str(err.get("msg", "Invalid value")),
            }
            for err in exc.errors()
        ]
        return problem_response(
            request,
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            error_code=ErrorCode.VALIDATION_ERROR,
            detail="Request validation failed.",
            errors=formatted,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled_exception path=%s error=%s", request.url.path, exc)
        return problem_response(
            request,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            error_code=ErrorCode.INTERNAL_ERROR,
            detail="An unexpected server error occurred.",
        )
