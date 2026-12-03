package io.intafaced.fix;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import quickfix.DataDictionary;
import quickfix.FixVersions;
import quickfix.Message;
import quickfix.ValidationSettings;
import quickfix.field.AvgPx;

/**
 * A client that validates with its FIX data dictionary (UseDataDictionary=Y) checks each incoming
 * ExecutionReport with DataDictionary.validate; a missing required field makes it send a Reject (#11606).
 * Nothing is filled on an accepted or refused order, so AvgPx is 0 (CumQty 0), not an invented price.
 */
class ExecutionReportDictionaryTest {
    private static MatchingOrderCommand order(String beginString) {
        return new MatchingOrderCommand(
                "clid-1", beginString, null, "BTC/USDT", "buy", "limit", "1.50", "100.25", "CLIENT", "GTC");
    }

    private static DataDictionary dictionary(String beginString) throws Exception {
        return new DataDictionary(FixVersions.BEGINSTRING_FIX42.equals(beginString) ? "FIX42.xml" : "FIX44.xml");
    }

    @ParameterizedTest
    @ValueSource(strings = {FixVersions.BEGINSTRING_FIX42, FixVersions.BEGINSTRING_FIX44})
    void acceptedOrderReportPassesTheClientsDictionary(String beginString) throws Exception {
        Message er = ExecutionReportFactory.fromAck(order(beginString), new MatchingAck(true, 9L));
        assertDoesNotThrow(() -> dictionary(beginString).validate(er, true, new ValidationSettings()), er.toString());
        assertEquals("0", er.getString(AvgPx.FIELD));
    }

    @ParameterizedTest
    @ValueSource(strings = {FixVersions.BEGINSTRING_FIX42, FixVersions.BEGINSTRING_FIX44})
    void refusedOrderReportPassesTheClientsDictionary(String beginString) throws Exception {
        Message er = ExecutionReportFactory.reject(order(beginString), "matching refused the order");
        assertDoesNotThrow(() -> dictionary(beginString).validate(er, true, new ValidationSettings()), er.toString());
        assertEquals("0", er.getString(AvgPx.FIELD));
    }
}
