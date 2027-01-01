export class ApiError extends Error {
  readonly status: number;
  readonly errorCode: string;

  constructor(status: number, errorCode: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.errorCode = errorCode;
  }
}

interface ProblemBody {
  error_code?: string;
  detail?: string;
  title?: string;
}

export async function parseApiError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as ProblemBody;
    const code = body.error_code ?? `HTTP_${response.status}`;
    const detail = body.detail ?? body.title ?? "Request failed.";
    return new ApiError(response.status, code, detail);
  } catch {
    return new ApiError(response.status, `HTTP_${response.status}`, "Request failed.");
  }
}
