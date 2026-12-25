package com.icode;

import java.util.Map;
import org.springframework.dao.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

class Failure extends RuntimeException {

    final int status;

    Failure(int status, String message) {
        super(message);
        this.status = status;
    }

    static Failure missing() {
        return new Failure(404, "记录不存在或已移除");
    }

    static Failure conflict(String message) {
        return new Failure(409, message);
    }
}

@RestControllerAdvice
class Errors {

    @ExceptionHandler(QuotaExceeded.class)
    ResponseEntity<?> quota(QuotaExceeded ex) {
        return ResponseEntity.status(409).body(
            Map.of(
                "code",
                "QUOTA_EXCEEDED",
                "message",
                ex.getMessage(),
                "resource",
                ex.resource,
                "used",
                ex.used,
                "cap",
                ex.cap
            )
        );
    }

    @ExceptionHandler(Failure.class)
    ResponseEntity<?> fail(Failure ex) {
        return ResponseEntity.status(ex.status).body(
            Map.of("code", "BUSINESS_" + ex.status, "message", ex.getMessage())
        );
    }

    @ExceptionHandler(DuplicateKeyException.class)
    ResponseEntity<?> duplicate() {
        return fail(Failure.conflict("名称、账号或编号已存在，请修改后重试"));
    }

    @ExceptionHandler(org.springframework.web.bind.MethodArgumentNotValidException.class)
    ResponseEntity<?> invalid(org.springframework.web.bind.MethodArgumentNotValidException ex) {
        var field = ex.getBindingResult().getFieldError();
        return ResponseEntity.badRequest().body(
            Map.of("message", "请检查必填项与输入格式", "field", field == null ? "" : field.getField())
        );
    }
}
