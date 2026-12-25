package com.icode;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class QuotasTest {

    private final JdbcTemplate db = mock(JdbcTemplate.class);
    private final Quotas quotas = new Quotas(new Store(db));

    @Test
    void regularRolesShareSeats() {
        assertEquals(Quotas.seat("EDITOR"), Quotas.seat("VIEWER"));
        assertNotEquals(Quotas.seat("ADMIN"), Quotas.seat("EDITOR"));
    }

    @Test
    void fullAndOverQuotaAreBothDenied() {
        when(
            db.queryForObject(startsWith("SELECT cap"), eq(Integer.class), eq(9L), eq(Quotas.QR))
        ).thenReturn(2);
        when(db.queryForObject(startsWith("SELECT COUNT"), eq(Integer.class), eq(9L))).thenReturn(3, 2, 1);
        QuotaExceeded over = assertThrows(QuotaExceeded.class, () -> quotas.check(9, Quotas.QR));
        assertEquals(3, over.used);
        assertEquals(2, over.cap);
        assertEquals(409, over.status);
        assertThrows(QuotaExceeded.class, () -> quotas.check(9, Quotas.QR));
        assertDoesNotThrow(() -> quotas.check(9, Quotas.QR));
    }

    @Test
    void preserveLastAdministrator() {
        when(db.queryForObject(startsWith("SELECT COUNT"), eq(Integer.class), eq(2L))).thenReturn(1, 2);
        assertThrows(Failure.class, () -> quotas.protectAdmin(2));
        assertDoesNotThrow(() -> quotas.protectAdmin(2));
    }
}
