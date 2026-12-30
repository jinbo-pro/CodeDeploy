package app

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"

	"golang.org/x/crypto/pbkdf2"
)

const (
	encryptedApp         = "CodeDeploy"
	encryptedKind        = "encrypted"
	encryptedVersion     = 1
	encryptedAlgorithm   = "AES-256-GCM"
	encryptedKDF         = "PBKDF2-HMAC-SHA256"
	encryptedIterations  = 210000
	encryptedSaltLength  = 16
	encryptedKeyLength   = 32
	encryptedMaxKDFIters = 2000000
)

// encryptedTextEnvelope 是加密导出文件的 JSON 信封。
type encryptedTextEnvelope struct {
	App        string `json:"app"`
	Kind       string `json:"kind"`
	Version    int    `json:"version"`
	Algorithm  string `json:"algorithm"`
	KDF        string `json:"kdf"`
	Iterations int    `json:"iterations"`
	Salt       string `json:"salt"`
	Nonce      string `json:"nonce"`
	Data       string `json:"data"`
}

// EncryptText 使用密码派生密钥并以 AES-256-GCM 加密文本，返回 JSON 信封。
func (s *SystemService) EncryptText(plaintext, password string) (string, error) {
	if strings.TrimSpace(password) == "" {
		return "", errors.New("密码不能为空")
	}
	salt := make([]byte, encryptedSaltLength)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("生成随机盐失败：%w", err)
	}
	key := pbkdf2.Key([]byte(password), salt, encryptedIterations, encryptedKeyLength, sha256.New)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", fmt.Errorf("初始化加密器失败：%w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("初始化加密器失败：%w", err)
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("生成随机数失败：%w", err)
	}
	sealed := gcm.Seal(nil, nonce, []byte(plaintext), nil)
	envelope := encryptedTextEnvelope{
		App:        encryptedApp,
		Kind:       encryptedKind,
		Version:    encryptedVersion,
		Algorithm:  encryptedAlgorithm,
		KDF:        encryptedKDF,
		Iterations: encryptedIterations,
		Salt:       base64.StdEncoding.EncodeToString(salt),
		Nonce:      base64.StdEncoding.EncodeToString(nonce),
		Data:       base64.StdEncoding.EncodeToString(sealed),
	}
	encoded, err := json.MarshalIndent(envelope, "", "  ")
	if err != nil {
		return "", fmt.Errorf("序列化加密结果失败：%w", err)
	}
	return string(encoded), nil
}

// DecryptText 使用密码解密 EncryptText 生成的 JSON 信封并返回明文。
func (s *SystemService) DecryptText(envelopeText, password string) (string, error) {
	if strings.TrimSpace(password) == "" {
		return "", errors.New("密码不能为空")
	}
	var envelope encryptedTextEnvelope
	if err := json.Unmarshal([]byte(envelopeText), &envelope); err != nil {
		return "", errors.New("加密文件格式不正确")
	}
	if envelope.App != encryptedApp || envelope.Kind != encryptedKind {
		return "", errors.New("文件不是 CodeDeploy 加密导出的数据")
	}
	if envelope.Version != encryptedVersion {
		return "", fmt.Errorf("不支持的加密文件版本：%d", envelope.Version)
	}
	if envelope.Algorithm != encryptedAlgorithm || envelope.KDF != encryptedKDF {
		return "", errors.New("不支持的加密算法")
	}
	if envelope.Iterations <= 0 || envelope.Iterations > encryptedMaxKDFIters {
		return "", errors.New("加密参数不正确")
	}
	salt, err := base64.StdEncoding.DecodeString(envelope.Salt)
	if err != nil || len(salt) == 0 {
		return "", errors.New("加密文件格式不正确")
	}
	nonce, err := base64.StdEncoding.DecodeString(envelope.Nonce)
	if err != nil {
		return "", errors.New("加密文件格式不正确")
	}
	data, err := base64.StdEncoding.DecodeString(envelope.Data)
	if err != nil {
		return "", errors.New("加密文件格式不正确")
	}
	key := pbkdf2.Key([]byte(password), salt, envelope.Iterations, encryptedKeyLength, sha256.New)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", fmt.Errorf("初始化解密器失败：%w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("初始化解密器失败：%w", err)
	}
	if len(nonce) != gcm.NonceSize() {
		return "", errors.New("加密文件格式不正确")
	}
	plain, err := gcm.Open(nil, nonce, data, nil)
	if err != nil {
		return "", errors.New("密码错误或文件已损坏")
	}
	return string(plain), nil
}
