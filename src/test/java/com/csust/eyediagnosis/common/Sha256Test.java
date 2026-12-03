package com.csust.eyediagnosis.common;

import org.junit.jupiter.api.Test;

import java.util.HexFormat;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;

class Sha256Test {
    @Test
    void hashesBinaryInputAsRawBytesAndLowercaseHex() {
        byte[] bytes = {0, 127, (byte) 128, (byte) 255};
        String expected = "89273d2f70b93285bb7ddb4bcee86a5347ca7159352e3cbdd20c23e9d1e507d3";

        assertArrayEquals(HexFormat.of().parseHex(expected), Sha256.digest(bytes));
        assertEquals(expected, Sha256.hex(bytes));
    }

    @Test
    void encodesTextAsUtf8() {
        assertEquals("75d425de79ae757a5f605a4daf1d50d81cd78ba13d73c22762772ea007da2abd",
                Sha256.hexUtf8("眼底"));
    }
}
