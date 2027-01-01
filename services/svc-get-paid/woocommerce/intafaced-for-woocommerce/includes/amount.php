<?php
/**
 * Exact decimal amounts as strings.
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

/**
 * Works on strings of digits only. bcmath and gmp are missing on some hosts, and one way of counting is easier to trust than two.
 * An amount is a plain decimal like "19.9", never negative. A "whole" is a string of digits.
 */
final class Amount {

	/** "019.90" becomes "19.9". Null when it is not a plain decimal. */
	public static function clean( $text ): ?string {
		if ( ! is_string( $text ) || ! preg_match( '/^(\d{1,80})(?:\.(\d{1,80}))?\z/', $text, $m ) ) {
			return null;
		}
		$decimals = rtrim( $m[2] ?? '', '0' );
		return self::trim( $m[1] ) . ( '' === $decimals ? '' : ".$decimals" );
	}

	/** As people write dollars: "19.9" becomes "19.90". A finer amount keeps every digit. */
	public static function dollars( string $amount ): string {
		$places = self::places( $amount );
		return $places >= 2 ? $amount : ( $places ? $amount . '0' : $amount . '.00' );
	}

	public static function places( string $amount ): int {
		$dot = strpos( $amount, '.' );
		return false === $dot ? 0 : strlen( $amount ) - $dot - 1;
	}

	/** -1, 0 or 1. */
	public static function compare( string $a, string $b ): int {
		$places = max( self::places( $a ), self::places( $b ) );
		return self::compare_whole( self::whole( $a, $places ), self::whole( $b, $places ) );
	}

	public static function add( string $a, string $b ): string {
		$places = max( self::places( $a ), self::places( $b ) );
		return self::from_whole( self::add_whole( self::whole( $a, $places ), self::whole( $b, $places ) ), $places );
	}

	/** Never below zero. */
	public static function subtract( string $a, string $b ): string {
		if ( self::compare( $a, $b ) <= 0 ) {
			return '0';
		}
		$places = max( self::places( $a ), self::places( $b ) );
		return self::from_whole( self::subtract_whole( self::whole( $a, $places ), self::whole( $b, $places ) ), $places );
	}

	public static function least( string $a, string $b ): string {
		return self::compare( $a, $b ) < 0 ? $a : $b;
	}

	private static function trim( string $digits ): string {
		$digits = ltrim( $digits, '0' );
		return '' === $digits ? '0' : $digits;
	}

	private static function whole( string $amount, int $places ): string {
		$parts = explode( '.', $amount );
		return self::trim( $parts[0] . str_pad( $parts[1] ?? '', $places, '0' ) );
	}

	private static function from_whole( string $digits, int $places ): string {
		if ( 0 === $places ) {
			return self::trim( $digits );
		}
		$digits = str_pad( $digits, $places + 1, '0', STR_PAD_LEFT );
		return (string) self::clean( substr( $digits, 0, -$places ) . '.' . substr( $digits, -$places ) );
	}

	private static function compare_whole( string $a, string $b ): int {
		$by_length = strlen( $a ) <=> strlen( $b );
		return 0 !== $by_length ? $by_length : strcmp( $a, $b ) <=> 0;
	}

	private static function add_whole( string $a, string $b ): string {
		$length = max( strlen( $a ), strlen( $b ) );
		$a      = str_pad( $a, $length, '0', STR_PAD_LEFT );
		$b      = str_pad( $b, $length, '0', STR_PAD_LEFT );
		$out    = '';
		$carry  = 0;
		for ( $i = $length - 1; $i >= 0; $i-- ) {
			$sum   = (int) $a[ $i ] + (int) $b[ $i ] + $carry;
			$out   = ( $sum % 10 ) . $out;
			$carry = intdiv( $sum, 10 );
		}
		return self::trim( $carry . $out );
	}

	/** `$a` is at least `$b`. */
	private static function subtract_whole( string $a, string $b ): string {
		$b      = str_pad( $b, strlen( $a ), '0', STR_PAD_LEFT );
		$out    = '';
		$borrow = 0;
		for ( $i = strlen( $a ) - 1; $i >= 0; $i-- ) {
			$digit  = (int) $a[ $i ] - (int) $b[ $i ] - $borrow;
			$borrow = $digit < 0 ? 1 : 0;
			$out    = ( $digit + 10 * $borrow ) . $out;
		}
		return self::trim( $out );
	}
}
